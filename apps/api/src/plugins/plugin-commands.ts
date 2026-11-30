import { HttpStatus, Injectable } from '@nestjs/common';
import { misfitLine } from '@octabyte-io/paperstack-plugin-sdk/core';
import { and, asc, desc, eq, inArray, ne, not, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { ProblemException } from '../api-pattern/problem.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Transaction } from '../database/database.js';
import {
  installedPlugins,
  type jobRunStates,
  liveJobRunStates,
  pluginJobRuns,
} from '../database/schema/index.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { FoundPlugin } from './plugin-catalogue.js';
import { PluginJobQueues } from './plugin-job-queues.js';
import { type Job, labelOf, readRuns, readSavedRun, runNotFound } from './plugin-job-run-reads.js';
import { startJobRun, tooManyRuns } from './plugin-job-starts.js';
import { stopJobRuns } from './plugin-job-stops.js';
import { PluginJobTimings } from './plugin-job-timings.js';
import { eventRunDaysOf } from './plugin-event-run-days.js';
import type { PluginEventRunDay, PluginJobRun, PluginJobRuns } from './plugin-jobs.schemas.js';
import { needsPlugins } from './plugin-needs.js';
import { needsSettings } from './plugin-required-settings.js';
import { notFound, PluginsService } from './plugins.service.js';

/** How many of a plugin's runs that ended its page lists. */
const pastRunsListed = 100;

/** A run of a plugin in an organization, as its path names it. */
export interface RunPath {
  displayName: string;
  jobs: readonly Job[];
  /** Picks the run, only among the plugin's runs there. */
  ofRun: SQL;
}

/**
 * Plugin commands and the job runs they start (ADR 0075, ADR 0080): the Owner or an Admin clicks a
 * command on the plugin's page, a run of its job is saved waiting with the command's key as its
 * dedupe key, and the plugin's queue tells the worker there is work.
 */
@Injectable()
export class PluginCommands {
  constructor(
    private readonly database: Database,
    private readonly plugins: PluginsService,
    private readonly recorder: AuditRecorder,
    private readonly queues: PluginJobQueues,
    private readonly clock: Clock,
    private readonly timings: PluginJobTimings,
  ) {}

  /**
   * Starts a run of command `key` of plugin `name` in the caller's organization, with the
   * command's fixed input, written as a `plugin.command_run` entry. Refused while the plugin isn't
   * installed, is off or held off ("Needs <plugin>" and "Needs settings" among the reasons), the
   * command's last run is still live, or the plugin has as many live runs there as it may ("Too
   * many runs waiting"); a refused click writes nothing.
   */
  async run(signedIn: SignedInContext, name: string, key: string): Promise<PluginJobRun> {
    const { organizationId } = signedIn.membership;
    const plugin = await this.runnable(organizationId, name);
    const { displayName, jobs = [], commands = [] } = plugin.manifest;
    const command = commands.find((each) => each.key === key);
    if (!command) {
      throw new ProblemException(
        HttpStatus.NOT_FOUND,
        'plugin_command_not_found',
        `${displayName} has no command ${key}.`,
      );
    }
    const { runId } = await startJobRun(this.database, this.queues, this.timings.mostLiveRuns, {
      prepare: async (tx) => ({
        run: {
          organizationId,
          installedPluginId: await this.lockOn(tx, plugin, organizationId, {
            offDetail: `${displayName} is off. Turn it on to use its commands.`,
            cantBe: 'can’t run commands',
          }),
          pluginName: name,
          job: command.job,
          input: command.input,
          dedupeKey: command.key,
          startedHow: 'command',
          command: command.key,
          startedBy: signedIn.user.id,
        },
        alongside: (tx) =>
          this.recorder.record(tx, signedIn, {
            activity: 'plugin.command_run',
            subject: { kind: 'plugin', id: name, name: displayName },
            details: { command: command.key, label: command.label },
          }),
      }),
      keyLive: () =>
        new ProblemException(
          HttpStatus.CONFLICT,
          'plugin_command_running',
          `${command.label} is running already.`,
        ),
      tooMany: tooManyRunsProblem,
      queue: true,
    });
    return readSavedRun(this.database, jobs, eq(pluginJobRuns.id, runId));
  }

  /**
   * Plugin `name`'s job runs in `organizationId` for its page: each of its commands' latest run,
   * its live runs, its latest past ones no event handler started, and those its event handlers
   * started grouped per job per day, judged in time zone `tz`. A plugin neither found nor
   * installed there is `404 plugin_not_found`.
   */
  async list(organizationId: string, name: string, tz: string): Promise<PluginJobRuns> {
    const readable = await this.plugins.readable(name);
    const saved = await this.plugins.saved(organizationId, name);
    if (!saved) {
      if (!readable) throw notFound();
      return { commandRuns: [], liveRuns: [], pastRuns: [], eventRunDays: [] };
    }
    const jobs = readable?.manifest.jobs ?? [];
    const ofPlugin = eq(pluginJobRuns.installedPluginId, saved.id);
    const live = inArray(pluginJobRuns.state, liveJobRunStates);
    const [commandRuns, liveRuns, pastRuns, eventRunDays] = await Promise.all([
      this.commandRuns(
        jobs,
        saved.id,
        (readable?.manifest.commands ?? []).map(({ key }) => key),
      ),
      readRuns(this.database, jobs, and(ofPlugin, live) as SQL, {
        order: [asc(pluginJobRuns.createdAt), asc(pluginJobRuns.id)],
      }),
      readRuns(
        this.database,
        jobs,
        and(ofPlugin, not(live), ne(pluginJobRuns.startedHow, 'event')) as SQL,
        { order: [desc(pluginJobRuns.endedAt), desc(pluginJobRuns.id)], limit: pastRunsListed },
      ),
      this.eventRunDays(jobs, saved.id, tz),
    ]);
    return { commandRuns, liveRuns, pastRuns, eventRunDays };
  }

  /**
   * The event-started runs of install row `installedPluginId` per job per day (see
   * {@link eventRunDaysOf}).
   */
  private async eventRunDays(
    jobs: readonly Job[],
    installedPluginId: string,
    tz: string,
  ): Promise<PluginEventRunDay[]> {
    const days = await eventRunDaysOf(this.database.db, installedPluginId, tz);
    const ids = days.flatMap(({ runIds }) => runIds);
    const runs =
      ids.length === 0 ? [] : await readRuns(this.database, jobs, inArray(pluginJobRuns.id, ids));
    return days.map(({ runIds, lastEndedAt, ...day }) => ({
      ...day,
      jobLabel: labelOf(jobs, day.job),
      lastEndedAt: lastEndedAt.toISOString(),
      runs: runIds.flatMap((id) => runs.filter((run) => run.id === id)),
    }));
  }

  /**
   * Stops run `runId` of plugin `name` in the caller's organization at once (ADR 0079's cut-off,
   * see {@link stopJobRuns}), saved as stopped by the caller and written as a `plugin.run_stopped`
   * entry. Only a waiting or running run stops: one that ended is `409 plugin_job_run_ended`; a run
   * not of this plugin there is `404 plugin_job_run_not_found`. A refused stop writes nothing.
   */
  async stop(signedIn: SignedInContext, name: string, runId: string): Promise<PluginJobRun> {
    const { displayName, jobs, ofRun } = await this.runPath(
      signedIn.membership.organizationId,
      name,
      runId,
    );
    await this.database.db.transaction(async (tx) => {
      const [found] = await tx
        .select({ job: pluginJobRuns.job, state: pluginJobRuns.state })
        .from(pluginJobRuns)
        .where(ofRun)
        .for('update');
      if (!found) throw runNotFound();
      if (!isLive(found.state)) {
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'plugin_job_run_ended',
          `This run of ${labelOf(jobs, found.job)} has ended already.`,
        );
      }
      await stopJobRuns(tx, ofRun, { why: 'person', by: signedIn.user.id }, this.clock.now());
      await this.recorder.record(tx, signedIn, {
        activity: 'plugin.run_stopped',
        subject: { kind: 'plugin', id: name, name: displayName },
        details: { job: found.job, label: labelOf(jobs, found.job), run: runId },
      });
    });
    return readSavedRun(this.database, jobs, ofRun);
  }

  /**
   * Plugin `name`'s run `runId` in `organizationId`, as its path names it, while the plugin is
   * installed there: else `404 plugin_not_found` or, when only the run can't be, `404
   * plugin_job_run_not_found` (a malformed id too). Whether the run is there is for the caller.
   */
  async runPath(organizationId: string, name: string, runId: string): Promise<RunPath> {
    const readable = await this.plugins.readable(name);
    const saved = await this.plugins.saved(organizationId, name);
    if (!saved) throw readable ? runNotFound() : notFound();
    const displayName =
      readable?.manifest.displayName ?? (await this.plugins.lastDisplayName(organizationId, name));
    if (!z.uuid().safeParse(runId).success) throw runNotFound();
    return {
      displayName,
      jobs: readable?.manifest.jobs ?? [],
      ofRun: and(eq(pluginJobRuns.id, runId), eq(pluginJobRuns.installedPluginId, saved.id)) as SQL,
    };
  }

  /**
   * Plugin `name` as found, when its commands may run in `organizationId`: it is installed there,
   * fits and can be read. Otherwise refused: `404 plugin_not_found` (neither found nor installed),
   * `409 plugin_not_installed`, `409 plugin_doesnt_fit` or `409 plugin_held_off`.
   */
  async runnable(organizationId: string, name: string): Promise<FoundPlugin> {
    const readable = await this.plugins.readable(name);
    const saved = await this.plugins.saved(organizationId, name);
    if (!saved) {
      if (!readable) throw notFound();
      throw notInstalled(readable.manifest.displayName);
    }
    if (!readable) {
      const displayName = await this.plugins.lastDisplayName(organizationId, name);
      throw new ProblemException(
        HttpStatus.CONFLICT,
        'plugin_held_off',
        this.plugins.heldOffDetail(name, displayName, 'its commands can’t run'),
      );
    }
    if (!readable.fit.fits) {
      throw new ProblemException(
        HttpStatus.CONFLICT,
        'plugin_doesnt_fit',
        misfitLine(readable.manifest.displayName, readable.fit, 'its commands can’t run'),
      );
    }
    return readable;
  }

  /**
   * Holds `plugin`'s install row in `organizationId` for `tx`, so a plugin being turned off right
   * now is waited for and the plugin's starts there take turns (see {@link startJobRun}), and answers the row's id while the plugin is on with its required
   * settings filled in and every plugin it needs running; else `409 plugin_not_installed`,
   * `409 plugin_off` (saying `offDetail`), `409 plugin_needs_plugins` (the plugin `cantBe`, such
   * as "can’t run commands", until it has them) or `409 plugin_needs_settings`.
   */
  async lockOn(
    tx: Transaction,
    plugin: FoundPlugin,
    organizationId: string,
    { offDetail, cantBe }: { offDetail: string; cantBe: string },
  ): Promise<string> {
    const { name, displayName } = plugin.manifest;
    const [saved] = await tx
      .select({ id: installedPlugins.id, enabled: installedPlugins.enabled })
      .from(installedPlugins)
      .where(
        and(eq(installedPlugins.organizationId, organizationId), eq(installedPlugins.name, name)),
      )
      .for('update');
    if (!saved) throw notInstalled(displayName);
    if (!saved.enabled) throw new ProblemException(HttpStatus.CONFLICT, 'plugin_off', offDetail);
    const { missingSettings, unmetNeeds } = await this.plugins.running.of(tx, {
      id: saved.id,
      organizationId,
      name,
      enabled: saved.enabled,
    });
    if (unmetNeeds.length > 0) {
      const needs = await this.plugins.unmetNeedsOf(organizationId, plugin, unmetNeeds);
      throw needsPlugins(displayName, cantBe, needs);
    }
    if (missingSettings.length > 0) throw needsSettings(missingSettings);
    return saved.id;
  }

  /** Each of `commands`' latest run of install row `installedPluginId`, in their order. */
  private async commandRuns(
    jobs: readonly Job[],
    installedPluginId: string,
    commands: string[],
  ): Promise<PluginJobRun[]> {
    if (commands.length === 0) return [];
    const latest = await this.database.db
      .selectDistinctOn([pluginJobRuns.command], { id: pluginJobRuns.id })
      .from(pluginJobRuns)
      .where(
        and(
          eq(pluginJobRuns.installedPluginId, installedPluginId),
          inArray(pluginJobRuns.command, commands),
        ),
      )
      .orderBy(pluginJobRuns.command, desc(pluginJobRuns.createdAt), desc(pluginJobRuns.id));
    if (latest.length === 0) return [];
    const runs = await readRuns(
      this.database,
      jobs,
      inArray(
        pluginJobRuns.id,
        latest.map(({ id }) => id),
      ),
    );
    return commands.flatMap((key) => runs.filter((run) => run.command === key));
  }
}

/** Whether a run in `state` is still waiting or running. */
export const isLive = (state: (typeof jobRunStates)[number]) =>
  (liveJobRunStates as readonly string[]).includes(state);

/** `409 plugin_too_many_runs`: the plugin has as many live runs in the organization as it may. */
export const tooManyRunsProblem = () =>
  new ProblemException(HttpStatus.CONFLICT, 'plugin_too_many_runs', tooManyRuns);

/** `409 plugin_not_installed`. */
const notInstalled = (displayName: string) =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'plugin_not_installed',
    `${displayName} isn’t installed.`,
  );
