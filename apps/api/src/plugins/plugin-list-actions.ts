import { HttpStatus, Injectable } from '@nestjs/common';
import { type PluginListAction } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { levelOfNeeds } from '@octabyte-io/paperstack-plugin-sdk/core';
import { and, asc, count, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { ProblemException } from '../api-pattern/problem.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Database, type Transaction } from '../database/database.js';
import { documents, pluginJobItems, pluginJobRuns } from '../database/schema/index.js';
import { allowing, inUse } from '../documents/document-in-use.js';
import { documentNotFound, isDocumentId } from '../documents/document-not-found.js';
import { checkRoleHolds } from '../roles/actions.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { Sight } from '../sight/sight.js';
import { foldersHiddenFromPlugins, SightService } from '../sight/sight.service.js';
import { PluginCommands, tooManyRunsProblem } from './plugin-commands.js';
import { type Job, labelOf, runNotFound } from './plugin-job-run-reads.js';
import { PluginJobQueues } from './plugin-job-queues.js';
import { startJobRun } from './plugin-job-starts.js';
import { PluginJobTimings } from './plugin-job-timings.js';
import type { StartedPluginJobRun } from './plugin-list-actions.schemas.js';

/**
 * Plugin list actions (ADR 0110, ADR 0111): a signed-in person starts one of a plugin's jobs on the
 * documents they selected, all or nothing. The selected ids are saved straight in as the run's job
 * items, so its listing step never runs and its input is `{}`; every start is a new run. The person
 * then follows that run, and only runs they started, with {@link PluginListActions.read}.
 */
@Injectable()
export class PluginListActions {
  constructor(
    private readonly database: Database,
    private readonly commands: PluginCommands,
    private readonly sight: SightService,
    private readonly recorder: AuditRecorder,
    private readonly queues: PluginJobQueues,
    private readonly timings: PluginJobTimings,
  ) {}

  /**
   * Starts list action `key` of plugin `name` for `signedIn` on `documentIds`, written as one
   * `plugin.list_action_run` entry naming the person and the count, and answers the run waiting.
   * Checked in this order: the plugin is installed, fits, can be read, is on and has every plugin
   * it needs and its required settings (the `409` codes of plugin commands, or `404
   * plugin_not_found`); its manifest lists the action (`404 plugin_list_action_not_found`); the
   * person's role holds the action's `needs` (`403 not_allowed`); the plugin has fewer live runs
   * than it may (`409 plugin_too_many_runs`); and every id is a document in use that the person
   * reaches at the level `needs` implies and plugins can see, else `404 document_not_found` as for
   * a missing one. A refused start makes no run and writes nothing.
   */
  async start(
    signedIn: SignedInContext,
    name: string,
    key: string,
    documentIds: readonly string[],
  ): Promise<StartedPluginJobRun> {
    const { organizationId, role } = signedIn.membership;
    const plugin = await this.commands.runnable(organizationId, name);
    const { displayName, jobs = [] } = plugin.manifest;
    const { runId } = await startJobRun(this.database, this.queues, this.timings.mostLiveRuns, {
      prepare: async (tx) => {
        const installedPluginId = await this.commands.lockOn(tx, plugin, organizationId, {
          offDetail: `${displayName} is off right now.`,
          cantBe: 'can’t run its list actions',
        });
        const found = plugin.manifest.ui?.listActions?.find((each) => each.key === key);
        if (!found) {
          throw new ProblemException(
            HttpStatus.NOT_FOUND,
            'plugin_list_action_not_found',
            `${displayName} has no list action ${key}.`,
          );
        }
        checkRoleHolds(role, found.needs);
        return {
          run: {
            organizationId,
            installedPluginId,
            pluginName: name,
            job: found.job,
            input: {},
            startedHow: 'list_action',
            startedBy: signedIn.user.id,
            itemCount: documentIds.length,
          },
          alongside: async (tx, madeId) => {
            await this.checkDocuments(tx, signedIn, documentIds, found);
            await tx
              .insert(pluginJobItems)
              .values(documentIds.map((item, position) => ({ runId: madeId, item, position })));
            await this.recorder.record(tx, signedIn, {
              activity: 'plugin.list_action_run',
              subject: { kind: 'plugin', id: name, name: displayName },
              details: {
                plugin: name,
                pluginName: displayName,
                action: found.key,
                label: found.label,
                job: found.job,
                run: madeId,
                documents: documentIds.length,
              },
            });
          },
        };
      },
      // A list action's run has no dedupe key: every start is a new run.
      keyLive: 'answer',
      tooMany: tooManyRunsProblem,
      queue: true,
    });
    return this.readRun(jobs, eq(pluginJobRuns.id, runId));
  }

  /**
   * Run `runId` of plugin `name` in the caller's organization, when `signedIn` started it: its
   * state, counts and failed document ids. Any other run, and a malformed id, is `404
   * plugin_job_run_not_found`; a plugin neither found nor installed there is `404
   * plugin_not_found`.
   */
  async read(signedIn: SignedInContext, name: string, runId: string): Promise<StartedPluginJobRun> {
    const { jobs, ofRun } = await this.commands.runPath(
      signedIn.membership.organizationId,
      name,
      runId,
    );
    return this.readRun(jobs, and(ofRun, eq(pluginJobRuns.startedBy, signedIn.user.id)) as SQL);
  }

  /**
   * The run `where` picks, as its starter follows it, its job labelled from `jobs`, counted in
   * documents: the items it was started with, each with the items its item step added.
   */
  private async readRun(jobs: readonly Job[], where: SQL): Promise<StartedPluginJobRun> {
    const [run] = await this.database.db
      .select({
        id: pluginJobRuns.id,
        job: pluginJobRuns.job,
        state: pluginJobRuns.state,
        itemCount: pluginJobRuns.itemCount,
        addedCount: pluginJobRuns.addedCount,
        createdAt: pluginJobRuns.createdAt,
        endedAt: pluginJobRuns.endedAt,
      })
      .from(pluginJobRuns)
      .where(where);
    if (!run) throw runNotFound();
    const failed = await this.database.db
      .select({ item: pluginJobItems.item, rootItem: pluginJobItems.rootItem })
      .from(pluginJobItems)
      .where(and(eq(pluginJobItems.runId, run.id), eq(pluginJobItems.state, 'failed')))
      .orderBy(asc(pluginJobItems.position));
    const failedDocumentIds = [...new Set(failed.map(({ item, rootItem }) => rootItem ?? item))];
    const documentCount = run.itemCount - run.addedCount;
    return {
      id: run.id,
      job: run.job,
      state: run.state,
      jobLabel: labelOf(jobs, run.job),
      itemCount: documentCount,
      doneCount:
        run.state === 'finished' || run.state === 'finished_with_failures'
          ? documentCount - failedDocumentIds.length
          : await this.documentsDone(run.id),
      failedCount: failedDocumentIds.length,
      failedDocumentIds,
      createdAt: run.createdAt.toISOString(),
      endedAt: run.endedAt?.toISOString() ?? null,
    };
  }

  /**
   * How many documents of run `runId`, not yet finished, are done: their item is done and so is
   * every item it added (done items are kept until the run finishes).
   */
  private async documentsDone(runId: string): Promise<number> {
    const added = alias(pluginJobItems, 'added');
    const [done] = await this.database.db
      .select({ count: count() })
      .from(pluginJobItems)
      .where(
        and(
          eq(pluginJobItems.runId, runId),
          isNull(pluginJobItems.rootItem),
          eq(pluginJobItems.state, 'done'),
          sql`not exists (${this.database.db
            .select({ one: sql`1` })
            .from(added)
            .where(
              and(
                eq(added.runId, runId),
                eq(added.rootItem, pluginJobItems.item),
                sql`${added.state} <> 'done'`,
              ),
            )})`,
        ),
      );
    return done?.count ?? 0;
  }

  /**
   * Refuses with `404 document_not_found`, as for a missing one, unless every one of `documentIds`
   * is a document in use in the caller's organization that `signedIn` reaches at the level
   * `action`'s `needs` implies, and that plugins can see (not limited, not in a limited folder).
   * Reads inside `tx`.
   */
  private async checkDocuments(
    tx: Transaction,
    signedIn: SignedInContext,
    documentIds: readonly string[],
    action: PluginListAction,
  ): Promise<void> {
    if (!documentIds.every(isDocumentId)) throw documentNotFound();
    const { organizationId } = signedIn.membership;
    const sight = await this.sight.of(signedIn, tx);
    const plugins = Sight.ofPlugin(await foldersHiddenFromPlugins(tx, organizationId));
    const [counted] = await tx
      .select({ documents: count() })
      .from(documents)
      .where(
        and(
          inArray(documents.id, [...documentIds]),
          eq(documents.organizationId, organizationId),
          inUse(sight),
          allowing(sight, levelOfNeeds(action.needs)),
          inUse(plugins),
        ),
      );
    if ((counted?.documents ?? 0) !== documentIds.length) throw documentNotFound();
  }
}
