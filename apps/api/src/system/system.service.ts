import { Injectable } from '@nestjs/common';
import { eq, inArray, min, sql } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { type doneMarkStates, eventDoneMarks, events } from '../database/schema/index.js';
import { ErrorReporter } from '../error-reports/error-reporter.js';
import { MetricsListener } from '../metrics/metrics-listener.js';
import { type PluginJobCount, PluginJobCounts } from '../plugins/plugin-job-counts.js';
import { ProblemException } from '../api-pattern/problem.js';
import type { JobQueueName } from '../queue/core-queue-names.js';
import { CoreQueues } from './core-queues.js';
import { FailedQueueItems } from './failed-queue-items.js';
import type { CoreQueueRow, SystemQueues } from './system.schemas.js';

/** One of PaperStack's own kinds of background work. */
type CoreQueue = CoreQueueRow['queue'];

/**
 * The whole install's background work right now, for the metrics (ADR 0144), which name no
 * organization: the rows Settings → System shows, counted across every organization.
 */
export interface InstallWork {
  queues: CoreQueueRow[];
  plugins: PluginJobCount[];
  /**
   * How long, in seconds, the oldest item still waiting in each queue has waited (0 while none
   * waits); thumbnails and file texts left out while the queue server can't be reached.
   */
  oldestWaitingSeconds: Partial<Record<CoreQueue, number>>;
}

/** A delivery line's states while it waits: for its first try, or trying again. */
const waitingLines: (typeof doneMarkStates)[number][] = ['waiting', 'trying_again'];

/** Seconds from `at` (milliseconds since 1970) to `now`, or 0 for nothing waiting. */
const secondsSince = (at: number | null, now: Date) =>
  at === null ? 0 : Math.max(0, (now.getTime() - at) / 1000);

/**
 * The install's background work right now, for Settings → System (ADR 0140) and the metrics (ADR
 * 0144): PaperStack's own queues and each plugin's job runs. Read afresh on each call, never kept.
 */
@Injectable()
export class SystemService {
  constructor(
    private readonly database: Database,
    private readonly jobQueues: CoreQueues,
    private readonly pluginJobs: PluginJobCounts,
    private readonly failedItems: FailedQueueItems,
    private readonly metricsListener: MetricsListener,
    private readonly reports: ErrorReporter,
    private readonly clock: Clock,
  ) {}

  /**
   * Thumbnails and file texts from the queue server (unreachable rows while it can't be reached),
   * event deliveries from the handlers' delivery lines in `organizationId`, the job runs of each
   * plugin installed there with plugin jobs, whether error reports are sent and where to, and
   * whether metrics are served.
   */
  async queues(organizationId: string): Promise<SystemQueues> {
    const [queues, plugins] = await Promise.all([
      this.coreRows(organizationId),
      this.pluginJobs.of(organizationId),
    ]);
    const port = this.metricsListener.port();
    const host = this.reports.trackerHost();
    return {
      queues,
      plugins,
      errorReports: { on: host !== undefined, host: host ?? null },
      metrics: { on: port !== undefined, port: port ?? null },
    };
  }

  /** The same rows for the whole install, with how long each queue's oldest item has waited. */
  async ofInstall(): Promise<InstallWork> {
    const [queues, plugins, thumbnails, fileTexts, deliveries] = await Promise.all([
      this.coreRows(undefined),
      this.pluginJobs.ofInstall(),
      this.jobQueues.oldestWaitingAt('thumbnails'),
      this.jobQueues.oldestWaitingAt('file-texts'),
      this.oldestDeliveryAt(),
    ]);
    const now = this.clock.now();
    const oldestWaitingSeconds: InstallWork['oldestWaitingSeconds'] = {
      'event-deliveries': secondsSince(deliveries, now),
    };
    if (thumbnails !== undefined) oldestWaitingSeconds.thumbnails = secondsSince(thumbnails, now);
    if (fileTexts !== undefined) oldestWaitingSeconds['file-texts'] = secondsSince(fileTexts, now);
    return { queues, plugins, oldestWaitingSeconds };
  }

  /** The three core rows, in `organizationId` (in every organization when undefined). */
  private coreRows(organizationId: string | undefined): Promise<CoreQueueRow[]> {
    return Promise.all([
      this.jobRow(organizationId, 'thumbnails'),
      this.jobRow(organizationId, 'file-texts'),
      this.deliveryRow(organizationId),
    ]);
  }

  /**
   * A job queue's counts: waiting and running from the queue server, failed as its failed-items
   * list in `organizationId` counts them (not a deleted version's), so the two agree.
   */
  private async jobRow(
    organizationId: string | undefined,
    queue: JobQueueName,
  ): Promise<CoreQueueRow> {
    const unreachable = { queue, reachable: false, waiting: null, running: null, failed: null };
    const counts = await this.jobQueues.counts(queue);
    if (!counts) return unreachable;
    try {
      const failed = await this.failedItems.count(organizationId, queue);
      return { queue, reachable: true, ...counts, failed };
    } catch (error) {
      if (error instanceof ProblemException) return unreachable;
      throw error;
    }
  }

  /**
   * Every handler's deliveries of the events of `organizationId` (of every organization when
   * undefined): waiting (or trying again) and failed.
   */
  private async deliveryRow(organizationId: string | undefined): Promise<CoreQueueRow> {
    const inStates = (states: (typeof doneMarkStates)[number][]) =>
      sql<number>`(count(*) filter (where ${inArray(eventDoneMarks.state, states)}))::int`;
    const [counts] = await this.database.db
      .select({ waiting: inStates(waitingLines), failed: inStates(['failed']) })
      .from(eventDoneMarks)
      .innerJoin(events, eq(events.id, eventDoneMarks.eventId))
      .where(organizationId === undefined ? undefined : eq(events.organizationId, organizationId));
    return {
      queue: 'event-deliveries',
      reachable: true,
      waiting: counts?.waiting ?? 0,
      running: null,
      failed: counts?.failed ?? 0,
    };
  }

  /** When the oldest event still waiting for a handler happened (milliseconds), or null for none. */
  private async oldestDeliveryAt(): Promise<number | null> {
    const [oldest] = await this.database.db
      .select({ at: min(events.happenedAt) })
      .from(eventDoneMarks)
      .innerJoin(events, eq(events.id, eventDoneMarks.eventId))
      .where(inArray(eventDoneMarks.state, waitingLines));
    return oldest?.at ? oldest.at.getTime() : null;
  }
}
