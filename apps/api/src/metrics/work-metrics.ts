import { Injectable } from '@nestjs/common';
import type { Counter, Histogram } from 'prom-client';
import { type CoreQueueName, coreQueueNames } from '../queue/core-queue-names.js';
import { Metrics } from './metrics.js';

/**
 * How one piece of work ended: done, a failed try that runs again, or given up (failed for good,
 * or its last try failed).
 */
export type WorkOutcome = 'done' | 'retrying' | 'gave_up';

const workOutcomes: readonly WorkOutcome[] = ['done', 'retrying', 'gave_up'];

/** The duration buckets of the worker's work, in seconds: from a tenth of a second to 5 minutes. */
const workBuckets = [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 300];

/**
 * The worker's own work metrics (ADR 0144): `paperstack_work_finished_total{queue, outcome}` and
 * `paperstack_work_duration_seconds{queue}` for each job and handler delivery,
 * `paperstack_plugin_job_items_finished_total{plugin, outcome}` and
 * `paperstack_plugin_job_item_duration_seconds{plugin}` for each plugin job item. Each is counted
 * where its ending line is written, so the line and the count always match; the counts add up
 * across workers. The worker's own queues start at 0 for every outcome.
 */
@Injectable()
export class WorkMetrics {
  private readonly finished: Counter<'queue' | 'outcome'>;
  private readonly durations: Histogram<'queue'>;
  private readonly itemsFinished: Counter<'plugin' | 'outcome'>;
  private readonly itemDurations: Histogram<'plugin'>;

  constructor(metrics: Metrics) {
    this.finished = metrics.counter({
      name: 'paperstack_work_finished_total',
      help: 'Tries of jobs and handler deliveries this worker ended, by queue and how they ended.',
      labelNames: ['queue', 'outcome'],
    });
    this.durations = metrics.histogram({
      name: 'paperstack_work_duration_seconds',
      help: 'How long each try of a job or handler delivery this worker ended took, by queue.',
      labelNames: ['queue'],
      buckets: workBuckets,
    });
    this.itemsFinished = metrics.counter({
      name: 'paperstack_plugin_job_items_finished_total',
      help: 'Tries of plugin job items this worker ended, by plugin and how they ended.',
      labelNames: ['plugin', 'outcome'],
    });
    this.itemDurations = metrics.histogram({
      name: 'paperstack_plugin_job_item_duration_seconds',
      help: 'How long each try of a plugin job item this worker ended took, by plugin.',
      labelNames: ['plugin'],
      buckets: workBuckets,
    });
    for (const queue of coreQueueNames) {
      for (const outcome of workOutcomes) this.finished.inc({ queue, outcome }, 0);
    }
  }

  /** Counts a try of a job or delivery of `queue` that ended with `outcome` after `durationMs`. */
  workEnded(queue: CoreQueueName, outcome: WorkOutcome, durationMs: number): void {
    this.finished.inc({ queue, outcome });
    this.durations.observe({ queue }, durationMs / 1000);
  }

  /** Counts a try of a job item of `plugin` that ended with `outcome` after `durationMs`. */
  itemEnded(plugin: string, outcome: WorkOutcome, durationMs: number): void {
    this.itemsFinished.inc({ plugin, outcome });
    this.itemDurations.observe({ plugin }, durationMs / 1000);
  }
}
