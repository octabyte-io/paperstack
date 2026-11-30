import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { retryWaitMs } from '@paperstack/limits';
import { Worker } from 'bullmq';
import { and, asc, eq, gt, inArray, not, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { Clock } from '../clock/clock.js';
import { Database, type Transaction } from '../database/database.js';
import { KeptListen } from '../database/kept-listen.js';
import { ErrorReporter } from '../error-reports/error-reporter.js';
import {
  installedPlugins,
  liveJobRunStates,
  pluginJobItems,
  pluginJobRuns,
  users,
} from '../database/schema/index.js';
import { runUnderRequestId } from '../logging/request-context.js';
import { WorkMetrics } from '../metrics/work-metrics.js';
import { QUEUE_PREFIX, QueueOutageLog } from '../queue/queue.module.js';
import { closeWorker } from '../queue/queue-worker.js';
import { PluginCatalogue } from './plugin-catalogue.js';
import { PLUGIN_HOOKS_REDIS_URL } from './plugin-hook-channel.js';
import { type NoCode, PluginHost } from './plugin-host.js';
import { type PluginJobItemWork, PluginJobQueues, pluginQueueName } from './plugin-job-queues.js';
import { errorLength, noCode, type StepLine, StepLines } from './plugin-job-step-lines.js';
import { jobRunsStoppedChannel } from './plugin-job-stops.js';
import { type AddItems, JobItemsRefused } from './plugin-job-start-answers.js';
import { PluginJobTimings } from './plugin-job-timings.js';
import type { HandlerOutcome, JobRunCall, ListingOutcome } from './plugin-process.js';
import { PluginRunning } from './plugin-running.js';

/**
 * Injection token of how many job items of one plugin run at once, across all workers (the
 * `PLUGIN_JOB_CONCURRENCY` setting, ADR 0080).
 */
export const PLUGIN_JOB_CONCURRENCY = Symbol('PluginJobConcurrency');

/** How many listed items are saved in one statement. */
const itemsPerInsert = 5000;

/** How long to wait before queueing again a run whose next step couldn't be queued. */
const owedRetryMs = 1000;

/** The item states still to work on. */
const openItemStates = ['waiting', 'running'] as const;

type JobRun = typeof pluginJobRuns.$inferSelect;

/**
 * What to queue once a step's outcome is saved: the run's next step, or (with `retry`) the same
 * step again after a wait; nothing when the run ended or was stopped.
 */
type Next = { retry?: Retry } | undefined;

/** Another try of a step after `tries` failed ones, once `waitMs` passed. */
interface Retry {
  tries: number;
  waitMs: number;
}

/** What to queue next on plugin `name`'s queue for a run (see {@link Next}). */
interface Queued {
  name: string;
  retry?: Retry;
}

/**
 * Works each plugin's queue of job items (ADR 0080): one BullMQ worker per plugin in the plugins
 * folder that lists jobs, read once as the worker starts, each working at most
 * `PLUGIN_JOB_CONCURRENCY` items at once, counted across all workers. A run's first step calls its job's
 * listing step, whose item ids (duplicates dropped; the job's key alone when it has none) are saved
 * in PostgreSQL before any item runs (ADR 0075); then its items run one after another, each in the
 * plugin's own process through the plugin host (ADR 0070). A run keeps one step in its plugin's
 * queue at a time, queueing the next when one ends, so the runs of one plugin take turns. Each item
 * and listing step is tried up to {@link PluginJobTimings.triesInAll} times with waits doubling;
 * the SDK's `ItemFailed` fails it at once. A failed item never stops the others; done items are
 * kept only as a count once the run ends. A run no longer live (stopped meanwhile) is left as it
 * is, and so is the result of a step whose run was stopped while it ran: told of the stop, the
 * worker cuts that step off at once, firing its `ctx.signal` as its time limit would. Each step
 * runs under the id of the request that started its run, and writes one ending line (ADR 0130).
 */
@Injectable()
export class PluginJobWorkers implements OnApplicationBootstrap {
  private readonly logger = new Logger('Plugins');
  private readonly connection: Redis;
  private readonly workers: Worker<PluginJobItemWork>[] = [];
  /**
   * The runs a step of which is being worked here now, each with what cuts that step off once the
   * run is stopped (ADR 0079).
   */
  private readonly working = new Map<string, AbortController>();
  /**
   * Runs being stopped, to cut off their steps worked here; without it, a stopped run's step still
   * runs to its end, its result ignored. Listened to again at the next step once lost.
   */
  private readonly stops: KeptListen;
  /** What to queue next for each run whose next step couldn't be queued (Valkey was down). */
  private readonly owed = new Map<string, Queued>();
  private owedRetry: NodeJS.Timeout | undefined;
  private carryingOn: Promise<void> = Promise.resolve();
  private stopping = false;
  private readonly stepLines: StepLines;

  constructor(
    @Inject(PLUGIN_HOOKS_REDIS_URL) redisUrl: string,
    @Inject(QUEUE_PREFIX) private readonly prefix: string,
    @Inject(PLUGIN_JOB_CONCURRENCY) private readonly concurrency: number,
    private readonly outages: QueueOutageLog,
    private readonly catalogue: PluginCatalogue,
    private readonly host: PluginHost,
    private readonly queues: PluginJobQueues,
    private readonly timings: PluginJobTimings,
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly running: PluginRunning,
    metrics: WorkMetrics,
    reports: ErrorReporter,
  ) {
    this.stepLines = new StepLines(
      this.logger,
      metrics,
      timings.triesInAll,
      (outcome) => this.cutOff(outcome),
      reports,
      (name) => catalogue.find(name)?.manifest.version,
    );
    this.stops = new KeptListen(
      database,
      jobRunsStoppedChannel,
      () => {
        this.cutOffStopped();
      },
      this.logger,
      {
        lost: 'Lost the connection that tells of stopped job runs',
        failed: 'Could not listen for stopped job runs',
      },
    );
    // No limit on retries: a command waits until the server is back rather than failing.
    this.connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    this.connection.on('error', (error) => {
      outages.lost(error);
    });
  }

  onApplicationBootstrap(): void {
    for (const { manifest } of this.catalogue.plugins) {
      if ((manifest.jobs ?? []).length === 0) continue;
      const worker = new Worker<PluginJobItemWork>(
        pluginQueueName(manifest.name),
        async (job) => {
          // A plugin held off by its data leaves the run waiting.
          await this.host.checkData(manifest.name);
          await this.work(job.data);
        },
        {
          connection: this.connection,
          prefix: this.prefix,
          concurrency: this.concurrency,
          removeOnComplete: { count: 0 },
          removeOnFail: { count: 1000 },
        },
      );
      worker.on('error', (error) => {
        this.outages.lost(error);
      });
      worker.on('failed', (job, error) => {
        this.logger.error(
          `Could not work job run ${job?.data.runId ?? 'unknown'} of plugin ${manifest.name}. ${error.message}`,
        );
      });
      this.workers.push(worker);
    }
    // Each time Valkey is reached, from the first on, live runs missing from their queues go back.
    this.connection.on('ready', () => {
      this.carryOn();
    });
    if (this.connection.status === 'ready') this.carryOn();
    if (this.workers.length > 0) void this.stops.keep();
  }

  /**
   * Lets the items running finish (each within its time limit) while Valkey is reached (see
   * `closeWorker`), then disconnects. An item cut off by the shutdown keeps its place, running,
   * for the next worker to try again.
   */
  async stop(): Promise<void> {
    this.stopping = true;
    clearTimeout(this.owedRetry);
    await Promise.all(this.workers.map((worker) => closeWorker(worker, this.connection)));
    this.workers.length = 0;
    await this.carryingOn;
    await this.stops.close();
    this.connection.disconnect();
  }

  /** Cuts off each step worked here whose run is no longer live. */
  private cutOffStopped(): void {
    const runIds = [...this.working.keys()];
    if (runIds.length === 0) return;
    this.database.db
      .select({ id: pluginJobRuns.id })
      .from(pluginJobRuns)
      .where(
        and(inArray(pluginJobRuns.id, runIds), not(inArray(pluginJobRuns.state, liveJobRunStates))),
      )
      .then(
        (ended) => {
          for (const { id } of ended) this.working.get(id)?.abort();
        },
        (error: unknown) => {
          this.logger.error(`Could not cut off the stopped job runs. ${String(error)}`);
        },
      );
  }

  /**
   * Puts back on its plugin's queue each live run (of a plugin this worker runs that is on) with
   * nothing queued and not being worked here: one whose next step couldn't be queued while Valkey
   * was down, one the api couldn't queue, or one a stopped worker left (ADR 0075). Caps each queue
   * at `PLUGIN_JOB_CONCURRENCY` first. Runs once at a time; one asked for meanwhile follows.
   */
  private carryOn(): void {
    if (this.stopping) return;
    this.carryingOn = this.carryingOn.then(() => this.putBack());
  }

  private async putBack(): Promise<void> {
    if (this.stopping || this.workers.length === 0) return;
    const withJobs = this.catalogue.plugins
      .filter(({ manifest }) => (manifest.jobs ?? []).length > 0)
      .map(({ manifest }) => manifest.name);
    const names = withJobs.filter((name) => this.host.mayRun(name));
    try {
      for (const name of withJobs) await this.queues.capAtOnce(name, this.concurrency);
      for (const [runId, owed] of this.owed) {
        if (await this.queues.add(owed.name, runId, owed.retry)) this.owed.delete(runId);
      }
      if (this.owed.size > 0) {
        this.owedRetry = setTimeout(() => {
          this.carryOn();
        }, owedRetryMs);
      }
      if (names.length === 0) return;
      const live = await this.database.db
        .select({ id: pluginJobRuns.id, name: pluginJobRuns.pluginName })
        .from(pluginJobRuns)
        .innerJoin(installedPlugins, eq(installedPlugins.id, pluginJobRuns.installedPluginId))
        .where(
          and(
            inArray(pluginJobRuns.state, liveJobRunStates),
            inArray(pluginJobRuns.pluginName, names),
            eq(installedPlugins.enabled, true),
          ),
        )
        .orderBy(asc(pluginJobRuns.createdAt));
      for (const name of names) {
        const runs = live.filter((run) => run.name === name).map((run) => run.id);
        if (runs.length === 0) continue;
        const queued = await this.queues.queuedRuns(name);
        const missing = runs.filter(
          (runId) => !queued.has(runId) && !this.working.has(runId) && !this.owed.has(runId),
        );
        let putBack = 0;
        for (const runId of missing) if (await this.queues.add(name, runId)) putBack += 1;
        if (putBack > 0) {
          this.logger.log(
            `Put ${String(putBack)} job ${putBack === 1 ? 'run' : 'runs'} of plugin ${name} back on its queue`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `Could not put the live job runs back on their queues; they go back once Valkey is reached again. ${String(error)}`,
      );
    }
  }

  /**
   * Works the next step of run `runId` (its listing step, or its next item, after `tries` failed
   * tries of it), when it is live and its plugin is on and runnable here, then queues what follows.
   */
  private async work(work: PluginJobItemWork): Promise<void> {
    const { runId } = work;
    // A second queued job of a run being worked here is dropped: the one working queues what follows.
    if (this.working.has(runId)) return;
    const cutOff = new AbortController();
    this.working.set(runId, cutOff);
    if (!this.stopping) void this.stops.keep();
    let next: Queued | undefined;
    try {
      next = await this.step(work, cutOff.signal);
    } finally {
      this.working.delete(runId);
    }
    if (!next) return;
    if (!(await this.queues.add(next.name, runId, next.retry))) {
      // Valkey can't be reached: queued once it is back (see carryOn).
      this.owed.set(runId, next);
    }
  }

  /**
   * Works the step, cut off once `cutOff` fires, and answers what to queue next, on the run's
   * plugin's queue. A step the shutdown cut off saves nothing.
   */
  private async step(
    { runId, tries = 0 }: PluginJobItemWork,
    cutOff: AbortSignal,
  ): Promise<Queued | undefined> {
    const started = await this.start(runId);
    if (!started) return undefined;
    const { run, startedBy, item } = started;
    const call: JobRunCall = {
      organizationId: run.organizationId,
      job: run.job,
      input: run.input,
      run: { id: run.id, job: run.job, startedBy },
    };
    const name = run.pluginName;
    const line: StepLine = {
      plugin: name,
      runId: run.id,
      ...(item !== undefined && { item }),
      attempt: tries + 1,
    };
    return runUnderRequestId(run.requestId, async () => {
      if (item === undefined) {
        const outcome = await this.stepLines.timed(line, () =>
          this.host.listJobItems(name, call, cutOff),
        );
        if (this.cutOff(outcome)) return undefined;
        const next = await this.listed(run, tries, outcome);
        return next && { name, ...next };
      }
      const outcome = await this.stepLines.timed(line, () =>
        this.host.runJobItem(name, { ...call, item }, this.adderOf(run.id, item), cutOff),
      );
      if (this.cutOff(outcome)) return undefined;
      const next = await this.worked(run, item, tries, outcome);
      return next && { name, ...next };
    });
  }

  /**
   * The `ctx.items.add` of one try of item `item` of run `runId` (ADR 0075): each add goes right
   * after the item and the items this try added before, in order, ids the run already has (or
   * that repeat) dropped, the run's item count growing with them, each naming the item the run
   * started with that it stems from; refused past the run's cap of items, and once the run is no
   * longer running.
   */
  private adderOf(runId: string, item: string): AddItems {
    let lastAdded: string = item;
    return (items) =>
      this.database.db.transaction(async (tx) => {
        const [run] = await tx
          .select({ state: pluginJobRuns.state, itemCount: pluginJobRuns.itemCount })
          .from(pluginJobRuns)
          .where(eq(pluginJobRuns.id, runId))
          .for('update');
        if (run?.state !== 'running') throw new JobItemsRefused('Its run was stopped.');
        const unique = [...new Set(items)];
        const had =
          unique.length === 0
            ? []
            : await tx
                .select({ item: pluginJobItems.item })
                .from(pluginJobItems)
                .where(and(eq(pluginJobItems.runId, runId), inArray(pluginJobItems.item, unique)));
        const kept = new Set(had.map((each) => each.item));
        const fresh = unique.filter((each) => !kept.has(each));
        if (fresh.length === 0) return;
        const { mostItems } = this.timings;
        if (run.itemCount + fresh.length > mostItems) {
          throw new JobItemsRefused(
            `Too many items (most is ${mostItems.toLocaleString('en-US')})`,
          );
        }
        const ofItem = (each: string) =>
          and(eq(pluginJobItems.runId, runId), eq(pluginJobItems.item, each));
        const [after] = await tx
          .select({ position: pluginJobItems.position })
          .from(pluginJobItems)
          .where(ofItem(lastAdded));
        const [adder] = await tx
          .select({ rootItem: pluginJobItems.rootItem })
          .from(pluginJobItems)
          .where(ofItem(item));
        const rootItem = adder?.rootItem ?? item;
        const from = (after?.position ?? -1) + 1;
        await tx
          .update(pluginJobItems)
          .set({ position: sql`${pluginJobItems.position} + ${fresh.length}` })
          .where(and(eq(pluginJobItems.runId, runId), gt(pluginJobItems.position, from - 1)));
        for (let start = 0; start < fresh.length; start += itemsPerInsert) {
          await tx.insert(pluginJobItems).values(
            fresh.slice(start, start + itemsPerInsert).map((added, index) => ({
              runId,
              item: added,
              position: from + start + index,
              rootItem,
            })),
          );
        }
        await tx
          .update(pluginJobRuns)
          .set({
            itemCount: sql`${pluginJobRuns.itemCount} + ${fresh.length}`,
            addedCount: sql`${pluginJobRuns.addedCount} + ${fresh.length}`,
          })
          .where(eq(pluginJobRuns.id, runId));
        lastAdded = fresh.at(-1) ?? lastAdded;
      });
  }

  /**
   * Whether `outcome` failed while this worker shuts down: the step was cut off, not the plugin's
   * doing, so it stays as it is (its item running) for the next worker to try again.
   */
  private cutOff(outcome: { ok: boolean }): boolean {
    return this.stopping && !outcome.ok;
  }

  /**
   * Marks run `runId` running with its next item running too, and answers it with the person who
   * started it and that item (none while its items are still to be listed); nothing when it is no
   * longer live, or its plugin is off, can't run here, no longer lists its job or needs settings
   * (it waits then).
   */
  private start(runId: string) {
    return this.database.db.transaction(async (tx) => {
      const [found] = await tx
        .select({
          run: pluginJobRuns,
          enabled: installedPlugins.enabled,
          startedBy: { id: users.id, name: users.name },
        })
        .from(pluginJobRuns)
        .innerJoin(installedPlugins, eq(installedPlugins.id, pluginJobRuns.installedPluginId))
        .leftJoin(users, eq(users.id, pluginJobRuns.startedBy))
        .where(and(eq(pluginJobRuns.id, runId), inArray(pluginJobRuns.state, liveJobRunStates)))
        .for('update', { of: pluginJobRuns });
      if (!found?.enabled || !this.host.mayRun(found.run.pluginName)) return undefined;
      const { run } = found;
      const manifest = this.catalogue.find(run.pluginName)?.manifest;
      // A job its version here no longer lists waits for the api, which stops its runs as it takes
      // that version in (ADR 0079).
      if (!manifest?.jobs?.some(({ key }) => key === run.job)) return undefined;
      const standing = await this.running.of(tx, {
        id: run.installedPluginId,
        organizationId: run.organizationId,
        name: run.pluginName,
        enabled: found.enabled,
      });
      // Held off ("Needs settings" too): it waits, as while the plugin is off.
      if (!standing.runs) return undefined;
      await tx
        .update(pluginJobRuns)
        .set({ state: 'running', startedAt: run.startedAt ?? this.clock.now() })
        .where(eq(pluginJobRuns.id, runId));
      const startedBy = run.startedBy === null ? null : found.startedBy;
      const [current] = await tx
        .select({ item: pluginJobItems.item })
        .from(pluginJobItems)
        .where(and(eq(pluginJobItems.runId, runId), inArray(pluginJobItems.state, openItemStates)))
        .orderBy(asc(pluginJobItems.position))
        .limit(1);
      if (!current) {
        if (run.itemCount === 0) return { run, startedBy, item: undefined };
        await this.end(tx, runId);
        return undefined;
      }
      await tx
        .update(pluginJobItems)
        .set({ state: 'running' })
        .where(and(eq(pluginJobItems.runId, runId), eq(pluginJobItems.item, current.item)));
      return { run, startedBy, item: current.item };
    });
  }

  /**
   * Saves what run `run`'s listing step, after `tries` failed tries, answered: its items, or the
   * run failed (too many items, no code, or no tries left), or another try.
   */
  private listed(run: JobRun, tries: number, outcome: ListingOutcome | NoCode): Promise<Next> {
    return this.ifStillRunning(run.id, async (tx) => {
      if (!outcome.ok) {
        if (outcome.why === 'no_code') return this.fail(tx, run.id, noCode);
        const retry = this.retryAfter(outcome, tries);
        if (retry) return retry;
        return this.fail(tx, run.id, `The listing step failed: ${outcome.reason}`);
      }
      const items = [...new Set(outcome.items ?? [run.job])];
      const { mostItems } = this.timings;
      if (items.length > mostItems) {
        return this.fail(
          tx,
          run.id,
          `Too many items (most is ${mostItems.toLocaleString('en-US')})`,
        );
      }
      for (let from = 0; from < items.length; from += itemsPerInsert) {
        await tx.insert(pluginJobItems).values(
          items.slice(from, from + itemsPerInsert).map((item, index) => ({
            runId: run.id,
            item,
            position: from + index,
          })),
        );
      }
      await tx
        .update(pluginJobRuns)
        .set({ itemCount: items.length })
        .where(eq(pluginJobRuns.id, run.id));
      if (items.length > 0) return {};
      await this.end(tx, run.id);
      return undefined;
    });
  }

  /**
   * Saves how item `item` of run `run` went after `tries` failed tries: done, failed (at once, or
   * with no tries left), or another try; then ends the run when no item is left.
   */
  private worked(
    run: JobRun,
    item: string,
    tries: number,
    outcome: HandlerOutcome | NoCode,
  ): Promise<Next> {
    return this.ifStillRunning(run.id, async (tx) => {
      const ofItem = and(eq(pluginJobItems.runId, run.id), eq(pluginJobItems.item, item));
      const ofRun = eq(pluginJobRuns.id, run.id);
      if (outcome.ok) {
        await tx.update(pluginJobItems).set({ state: 'done' }).where(ofItem);
        await tx
          .update(pluginJobRuns)
          .set({ doneCount: sql`${pluginJobRuns.doneCount} + 1` })
          .where(ofRun);
      } else if (outcome.why === 'no_code') {
        return this.fail(tx, run.id, noCode);
      } else {
        const retry = this.retryAfter(outcome, tries);
        if (retry) {
          await tx.update(pluginJobItems).set({ state: 'waiting' }).where(ofItem);
          return retry;
        }
        await tx
          .update(pluginJobItems)
          .set({ state: 'failed', error: outcome.reason.slice(0, errorLength) })
          .where(ofItem);
        await tx
          .update(pluginJobRuns)
          .set({ failedCount: sql`${pluginJobRuns.failedCount} + 1` })
          .where(ofRun);
      }
      const [left] = await tx
        .select({ item: pluginJobItems.item })
        .from(pluginJobItems)
        .where(and(eq(pluginJobItems.runId, run.id), inArray(pluginJobItems.state, openItemStates)))
        .limit(1);
      if (left) return {};
      await this.end(tx, run.id);
      return undefined;
    });
  }

  /**
   * Runs `save` in a transaction holding run `runId`, when it is still running; a run stopped
   * meanwhile ignores the result.
   */
  private ifStillRunning(runId: string, save: (tx: Transaction) => Promise<Next>): Promise<Next> {
    return this.database.db.transaction(async (tx) => {
      const [now] = await tx
        .select({ state: pluginJobRuns.state })
        .from(pluginJobRuns)
        .where(eq(pluginJobRuns.id, runId))
        .for('update');
      return now?.state === 'running' ? save(tx) : undefined;
    });
  }

  /** The retry after a failed try (of `tries` already failed), or none: given up, or no tries left. */
  private retryAfter(outcome: { why: string }, tries: number): Next {
    const failed = tries + 1;
    if (outcome.why === 'gave_up' || failed >= this.timings.triesInAll) return undefined;
    return { retry: { tries: failed, waitMs: retryWaitMs(this.timings.firstRetryMs, failed) } };
  }

  /** Ends run `runId` failed with `problem` (cut short), no item kept. */
  private async fail(tx: Transaction, runId: string, problem: string): Promise<Next> {
    await tx.delete(pluginJobItems).where(eq(pluginJobItems.runId, runId));
    await tx
      .update(pluginJobRuns)
      .set({ state: 'failed', problem: problem.slice(0, errorLength), endedAt: this.clock.now() })
      .where(eq(pluginJobRuns.id, runId));
    return undefined;
  }

  /**
   * Ends run `runId` with every item worked: finished, or finished with failures when any item
   * failed. Its done items are kept only as their count.
   */
  private async end(tx: Transaction, runId: string): Promise<void> {
    await tx
      .delete(pluginJobItems)
      .where(and(eq(pluginJobItems.runId, runId), eq(pluginJobItems.state, 'done')));
    await tx
      .update(pluginJobRuns)
      .set({
        state: sql`case when ${pluginJobRuns.failedCount} > 0 then 'finished_with_failures' else 'finished' end`,
        endedAt: this.clock.now(),
      })
      .where(eq(pluginJobRuns.id, runId));
  }
}
