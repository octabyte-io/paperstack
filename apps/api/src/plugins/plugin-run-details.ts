import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ProblemException } from '../api-pattern/problem.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Database } from '../database/database.js';
import { pluginJobItems, pluginJobRuns } from '../database/schema/index.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { isLive, PluginCommands, tooManyRunsProblem } from './plugin-commands.js';
import { PluginJobQueues } from './plugin-job-queues.js';
import { labelOf, readRuns, readSavedRun, runNotFound } from './plugin-job-run-reads.js';
import { startJobRun } from './plugin-job-starts.js';
import { PluginJobTimings } from './plugin-job-timings.js';
import type { FailedItem, PluginJobRun, PluginJobRunDetails } from './plugin-jobs.schemas.js';

/** How many of a run's failed items its details list; the CSV holds them all. */
const failedItemsListed = 100;

/** How many failed items the CSV reads at a time. */
const csvBatch = 1000;

/**
 * A job run's details panel on its plugin's page (ADR 0075): the run with its failed items and
 * their errors, all of them as CSV, and "Try the failed ones again".
 */
@Injectable()
export class PluginRunDetails {
  constructor(
    private readonly database: Database,
    private readonly commands: PluginCommands,
    private readonly recorder: AuditRecorder,
    private readonly queues: PluginJobQueues,
    private readonly timings: PluginJobTimings,
  ) {}

  /**
   * Run `runId` of plugin `name` in `organizationId` with its first 100 failed items, in their
   * order; a run not of this plugin there is `404 plugin_job_run_not_found`.
   */
  async read(organizationId: string, name: string, runId: string): Promise<PluginJobRunDetails> {
    const { jobs, ofRun } = await this.commands.runPath(organizationId, name, runId);
    const [run] = await readRuns(this.database, jobs, ofRun);
    if (!run) throw runNotFound();
    const failedItems = await this.failedItems(runId, failedItemsListed);
    return { ...run, failedItems: failedItems.map(({ item, error }) => ({ item, error })) };
  }

  /**
   * Every failed item of run `runId` of plugin `name` in `organizationId`, in their order, read a
   * batch at a time as they are sent; a run not of this plugin there is `404
   * plugin_job_run_not_found`.
   */
  async allFailedItems(
    organizationId: string,
    name: string,
    runId: string,
  ): Promise<AsyncGenerator<FailedItem[]>> {
    const { ofRun } = await this.commands.runPath(organizationId, name, runId);
    const [found] = await this.database.db
      .select({ id: pluginJobRuns.id })
      .from(pluginJobRuns)
      .where(ofRun);
    if (!found) throw runNotFound();
    return this.batchesOf(runId);
  }

  /**
   * "Try the failed ones again": starts a new run of run `runId`'s job with only its failed items,
   * in their order, and its original input, started by the caller as a retry of it, and written as
   * a `plugin.failed_items_retried` entry. The old run stays as it was. Refused as a command click
   * is while the plugin can't run its commands (off among the reasons), and for a run still live
   * (`409 plugin_job_run_live`), one whose job this version no longer lists (`409
   * plugin_job_not_in_version`), one with no failed items (`409 plugin_job_run_no_failures`) or
   * one whose retry is still live (`409 plugin_job_run_retrying`), and past the plugin's cap of
   * live runs (`409 plugin_too_many_runs`). A refused retry writes nothing.
   */
  async retry(signedIn: SignedInContext, name: string, runId: string): Promise<PluginJobRun> {
    const { organizationId } = signedIn.membership;
    const plugin = await this.commands.runnable(organizationId, name);
    const { displayName, jobs = [] } = plugin.manifest;
    if (!z.uuid().safeParse(runId).success) throw runNotFound();
    const failed = and(eq(pluginJobItems.runId, runId), eq(pluginJobItems.state, 'failed'));
    const { runId: newId } = await startJobRun(
      this.database,
      this.queues,
      this.timings.mostLiveRuns,
      {
        prepare: async (tx) => {
          const installedPluginId = await this.commands.lockOn(tx, plugin, organizationId, {
            offDetail: `${displayName} is off. Turn it on to try failed items again.`,
            cantBe: 'can’t try failed items again',
          });
          const [found] = await tx
            .select({
              job: pluginJobRuns.job,
              state: pluginJobRuns.state,
              input: pluginJobRuns.input,
            })
            .from(pluginJobRuns)
            .where(
              and(
                eq(pluginJobRuns.id, runId),
                eq(pluginJobRuns.installedPluginId, installedPluginId),
              ),
            )
            .for('share');
          if (!found) throw runNotFound();
          const label = labelOf(jobs, found.job);
          if (isLive(found.state)) {
            throw new ProblemException(
              HttpStatus.CONFLICT,
              'plugin_job_run_live',
              `This run of ${label} is still running. Try its failed items again once it ends.`,
            );
          }
          if (!jobs.some(({ key }) => key === found.job)) {
            throw new ProblemException(
              HttpStatus.CONFLICT,
              'plugin_job_not_in_version',
              `This version of ${displayName} has no job ${found.job}, so its failed items can’t be tried again.`,
            );
          }
          const [counted] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(pluginJobItems)
            .where(failed);
          const items = counted?.count ?? 0;
          if (items === 0) {
            throw new ProblemException(
              HttpStatus.CONFLICT,
              'plugin_job_run_no_failures',
              `This run of ${label} has no failed items to try again.`,
            );
          }
          return {
            run: {
              organizationId,
              installedPluginId,
              pluginName: name,
              job: found.job,
              input: found.input,
              // So two quick clicks never make two live retries of one run.
              dedupeKey: `retry:${runId}`,
              startedHow: 'retry',
              retryOf: runId,
              startedBy: signedIn.user.id,
              itemCount: items,
            },
            alongside: async (tx, madeId) => {
              await tx.execute(sql`
                insert into ${pluginJobItems} (run_id, item, position)
                select ${madeId}::uuid, item, (row_number() over (order by position))::int - 1
                from ${pluginJobItems} where ${failed}`);
              await this.recorder.record(tx, signedIn, {
                activity: 'plugin.failed_items_retried',
                subject: { kind: 'plugin', id: name, name: displayName },
                details: { job: found.job, label, run: runId, items },
              });
            },
          };
        },
        keyLive: () =>
          new ProblemException(
            HttpStatus.CONFLICT,
            'plugin_job_run_retrying',
            'The failed items of this run are being tried again already.',
          ),
        tooMany: tooManyRunsProblem,
        queue: true,
      },
    );
    return readSavedRun(this.database, jobs, eq(pluginJobRuns.id, newId));
  }

  /** Run `runId`'s failed items in their order after position `after`, at most `limit`. */
  private failedItems(runId: string, limit: number, after = -1) {
    return this.database.db
      .select({
        item: pluginJobItems.item,
        error: pluginJobItems.error,
        position: pluginJobItems.position,
      })
      .from(pluginJobItems)
      .where(
        and(
          eq(pluginJobItems.runId, runId),
          eq(pluginJobItems.state, 'failed'),
          gt(pluginJobItems.position, after),
        ),
      )
      .orderBy(asc(pluginJobItems.position))
      .limit(limit);
  }

  /** Every failed item of run `runId`, a batch at a time. */
  private async *batchesOf(runId: string): AsyncGenerator<FailedItem[]> {
    let after = -1;
    for (;;) {
      const batch = await this.failedItems(runId, csvBatch, after);
      const last = batch.at(-1);
      if (!last) return;
      yield batch.map(({ item, error }) => ({ item, error }));
      after = last.position;
    }
  }
}
