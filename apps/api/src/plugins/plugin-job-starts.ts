import { Injectable } from '@nestjs/common';
import { jobStartLimits } from '@paperstack/limits';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import { Database, type Queryable, type Transaction } from '../database/database.js';
import { installedPlugins, liveJobRunStates, pluginJobRuns } from '../database/schema/index.js';
import { currentRequestContext } from '../logging/request-context.js';
import { PluginCatalogue } from './plugin-catalogue.js';
import { PluginJobQueues } from './plugin-job-queues.js';
import { JobStartRefused } from './plugin-job-start-answers.js';
import { PluginJobTimings } from './plugin-job-timings.js';

/** What a plugin is told past its cap of waiting and running runs (ADR 0080). */
export const tooManyRuns = 'Too many runs waiting';

/** How a plugin's own start of a job came about: from an event handler, or from `onEnable`. */
export type PluginStartHow = 'event' | 'turn_on';

/** One start of a job a plugin asked for with `ctx.jobs.start`. */
export interface PluginJobStart {
  organizationId: string;
  /** The plugin's fixed name. */
  name: string;
  job: string;
  /** The job's input as the plugin passed it (JSON null when left out). */
  input: unknown;
  /** The dedupe key, when given. */
  key?: string;
  how: PluginStartHow;
}

/** The waiting or running runs of install row `installedPluginId`. */
const liveRunsOf = (installedPluginId: string) =>
  and(
    eq(pluginJobRuns.installedPluginId, installedPluginId),
    inArray(pluginJobRuns.state, liveJobRunStates),
  );

/** The id of the live run of install row `installedPluginId` with dedupe key `key`, if any. */
async function liveRunWithKey(
  tx: Transaction,
  installedPluginId: string,
  key: string,
): Promise<string | undefined> {
  const [found] = await tx
    .select({ id: pluginJobRuns.id })
    .from(pluginJobRuns)
    .where(and(liveRunsOf(installedPluginId), eq(pluginJobRuns.dedupeKey, key)));
  return found?.id;
}

/** How many runs of install row `installedPluginId` are waiting or running. */
async function liveRunCount(tx: Transaction, installedPluginId: string): Promise<number> {
  const [counted] = await tx
    .select({ runs: count() })
    .from(pluginJobRuns)
    .where(liveRunsOf(installedPluginId));
  return counted?.runs ?? 0;
}

/** A run to save waiting, its job's input as plain JSON (JSON null when there is none). */
type NewJobRun = Omit<typeof pluginJobRuns.$inferInsert, 'input'> & { input: unknown };

/**
 * A run to save, and what to save in the same transaction with it once saved as `runId`: its
 * items, its audit entry.
 */
interface PreparedJobRun {
  run: NewJobRun;
  alongside?: (tx: Transaction, runId: string) => Promise<void>;
}

/** One start of a job run, however it came about (ADR 0075), as {@link startJobRun} does it. */
export interface JobRunStart {
  /**
   * In the start's transaction: holds the plugin's install row `for update`, so the plugin's
   * starts in the organization take turns and its dedupe keys and cap hold exactly, and answers
   * the run to save and what goes with it; throws why not.
   */
  prepare(tx: Transaction): Promise<PreparedJobRun>;
  /**
   * What a live run with the new run's dedupe key means: `'answer'` that run instead (never
   * counted toward the cap), or throw the error this makes.
   */
  keyLive: 'answer' | (() => Error);
  /** Makes the error thrown past the cap of live runs. */
  tooMany: () => Error;
  /** Whether the new run goes on its plugin's queue at once (see {@link queueTurnOnRuns}). */
  queue: boolean;
}

/** The run a start answers, and whether it just saved it. */
export interface StartedRun {
  runId: string;
  isNew: boolean;
}

/**
 * Starts a job run as `start` says: saves it waiting, with the id of the request it was started
 * in, when it was (ADR 0130), unless a live run has its dedupe key or the
 * plugin has `mostLiveRuns` live runs in the organization already, then queues it. One that can't
 * be queued now goes back once Valkey is reached.
 */
export async function startJobRun(
  database: Database,
  queues: PluginJobQueues,
  mostLiveRuns: number,
  start: JobRunStart,
): Promise<StartedRun> {
  const started = await database.db.transaction(async (tx) => {
    const { run, alongside } = await start.prepare(tx);
    if (run.dedupeKey) {
      const live = await liveRunWithKey(tx, run.installedPluginId, run.dedupeKey);
      if (live !== undefined) {
        if (start.keyLive === 'answer') return { run, runId: live, isNew: false };
        throw start.keyLive();
      }
    }
    if ((await liveRunCount(tx, run.installedPluginId)) >= mostLiveRuns) throw start.tooMany();
    const [inserted] = await tx
      .insert(pluginJobRuns)
      // As JSON text, so a run with no input saves JSON null, not SQL null.
      .values({
        ...run,
        input: sql`${JSON.stringify(run.input ?? null)}::jsonb`,
        requestId: currentRequestContext()?.requestId ?? null,
      })
      .returning({ id: pluginJobRuns.id });
    if (!inserted) throw new Error('The job run was not saved');
    await alongside?.(tx, inserted.id);
    return { run, runId: inserted.id, isNew: true };
  });
  const { run, runId, isNew } = started;
  if (isNew && start.queue) await queues.add(run.pluginName, runId);
  return { runId, isNew };
}

/**
 * Puts on plugin `name`'s queue each live run of install row `installedPluginId`, as turning the
 * plugin on has just been saved: the runs its `onEnable` started wait for that.
 */
export async function queueTurnOnRuns(
  db: Queryable,
  queues: PluginJobQueues,
  installedPluginId: string,
  name: string,
): Promise<void> {
  const live = await db
    .select({ id: pluginJobRuns.id })
    .from(pluginJobRuns)
    .where(liveRunsOf(installedPluginId))
    .orderBy(asc(pluginJobRuns.createdAt));
  for (const { id } of live) await queues.add(name, id);
}

/**
 * Queues again each live run of install row `installedPluginId` (plugin `name`) with nothing in
 * its queue, while the plugin is on: those that waited while it was held off ("Needs settings",
 * "Needs <plugin>") carry on now (ADR 0079).
 */
export async function carryOnRuns(
  db: Queryable,
  queues: PluginJobQueues,
  installedPluginId: string,
  name: string,
): Promise<void> {
  const live = await db
    .select({ id: pluginJobRuns.id })
    .from(pluginJobRuns)
    .innerJoin(installedPlugins, eq(installedPlugins.id, pluginJobRuns.installedPluginId))
    .where(and(liveRunsOf(installedPluginId), eq(installedPlugins.enabled, true)));
  await queues.putBack(
    name,
    live.map(({ id }) => id),
  );
}

/**
 * Deletes the runs of install row `installedPluginId` that its `onEnable` started and that still
 * wait, as turning the plugin on didn't go through: they would never run.
 */
export async function dropTurnOnRuns(db: Queryable, installedPluginId: string): Promise<void> {
  await db
    .delete(pluginJobRuns)
    .where(
      and(
        eq(pluginJobRuns.installedPluginId, installedPluginId),
        eq(pluginJobRuns.startedHow, 'turn_on'),
        eq(pluginJobRuns.state, 'waiting'),
      ),
    );
}

/**
 * The starts of jobs plugins make themselves (ADR 0075), in the worker: from an event handler (the
 * run queued at once) or from `onEnable` (queued by the api once the switch is saved on). A start
 * whose dedupe key matches a live run of the plugin in the organization answers that run, and
 * never counts toward the cap of {@link PluginJobTimings.mostLiveRuns} live runs, past which it is
 * refused with "Too many runs waiting".
 */
@Injectable()
export class PluginJobStarts {
  constructor(
    private readonly database: Database,
    private readonly catalogue: PluginCatalogue,
    private readonly queues: PluginJobQueues,
    private readonly timings: PluginJobTimings,
  ) {}

  /**
   * Starts the run `start` asks for, or answers the live one with its key; its id either way.
   * Throws {@link JobStartRefused} with why not.
   */
  async start(start: PluginJobStart): Promise<string> {
    const { name, job } = start;
    const jobs = this.catalogue.find(name)?.manifest.jobs ?? [];
    if (!jobs.some(({ key }) => key === job)) {
      throw new JobStartRefused(`The plugin’s manifest lists no job ${job}.`);
    }
    if (Buffer.byteLength(JSON.stringify(start.input ?? null)) > jobStartLimits.mostInputBytes) {
      throw new JobStartRefused(
        `The job’s input is over ${String(jobStartLimits.mostInputBytes / 1024)} KB; pass ids, not whole documents.`,
      );
    }
    const { runId } = await startJobRun(this.database, this.queues, this.timings.mostLiveRuns, {
      prepare: async (tx) => {
        const [saved] = await tx
          .select({ id: installedPlugins.id, enabled: installedPlugins.enabled })
          .from(installedPlugins)
          .where(
            and(
              eq(installedPlugins.organizationId, start.organizationId),
              eq(installedPlugins.name, name),
            ),
          )
          .for('update');
        if (!saved) throw new JobStartRefused('The plugin isn’t installed in this organization.');
        if (start.how === 'event' && !saved.enabled) {
          throw new JobStartRefused('The plugin is off, so it can’t start a job.');
        }
        return {
          run: {
            organizationId: start.organizationId,
            installedPluginId: saved.id,
            pluginName: name,
            job,
            input: start.input,
            dedupeKey: start.key ?? null,
            startedHow: start.how,
          },
        };
      },
      keyLive: 'answer',
      tooMany: () => new JobStartRefused(tooManyRuns),
      // A run started by turning the plugin on waits until the switch is saved on (see the api's
      // turning on).
      queue: start.how === 'event',
    });
    return runId;
  }
}
