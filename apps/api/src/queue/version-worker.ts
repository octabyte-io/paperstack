import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { type Job, UnrecoverableError, Worker } from 'bullmq';
import { stopwatch } from '@paperstack/error-reports';
import type { ErrorReporter } from '../error-reports/error-reporter.js';
import { errorText } from '../logging/logged-error.js';
import { runUnderRequestId } from '../logging/request-context.js';
import type { WorkMetrics, WorkOutcome } from '../metrics/work-metrics.js';
import type { QueueOutageLog } from './queue.module.js';
import { QueueWorker } from './queue-worker.js';
import type { VersionJob, VersionJobNames } from './version-jobs.js';

/** Where a worker's queue server is and how many jobs it runs at once. */
export interface VersionWorkerOptions {
  redisUrl: string;
  concurrency: number;
}

/** What a worker takes off its queue and how it names its failures in the log. */
export interface VersionWorkerQueue {
  /** The queue's name, such as `thumbnails`. */
  name: string;
  prefix: string;
  names: VersionJobNames;
}

/**
 * How long failed jobs are kept: 30 days, and at most 10,000 of them, so Settings → System can
 * list and retry them (ADR 0140). While one is kept, the catch-up skips its version.
 */
const keepFailed = { age: 30 * 24 * 60 * 60, count: 10_000 };

/**
 * Takes one kind of version job off its queue, `concurrency` at a time. Its connection waits for
 * the queue server however long it is down, reconnecting with growing waits, and never crashes the
 * worker. A job that fails for a passing reason (or stalls twice) is tried again after a wait that
 * doubles each time, from `firstRetryMs()` on; one that fails for good (an `UnrecoverableError`) is
 * not. Completed jobs are removed at once.
 */
export abstract class VersionWorker
  extends QueueWorker<VersionJob>
  implements OnApplicationBootstrap
{
  private readonly logger: Logger;

  constructor(
    private readonly options: VersionWorkerOptions,
    private readonly queue: VersionWorkerQueue,
    outages: QueueOutageLog,
    private readonly metrics: WorkMetrics,
    private readonly reports: ErrorReporter,
  ) {
    super(options.redisUrl, outages);
    this.logger = new Logger(queue.names.logContext);
  }

  /** Does one job: the version's thumbnail, file text, … */
  protected abstract run(versionId: string): Promise<void>;

  /** The wait before a job's second try, doubling before each try after it. */
  protected abstract firstRetryMs(): number;

  onApplicationBootstrap(): void {
    this.worker = new Worker<VersionJob>(
      this.queue.name,
      (job) => runUnderRequestId(job.data.requestId, () => this.tryJob(job)),
      {
        connection: this.connection,
        prefix: this.queue.prefix,
        concurrency: this.options.concurrency,
        removeOnComplete: { count: 0 },
        removeOnFail: keepFailed,
        maxStalledCount: 1,
        settings: {
          backoffStrategy: (attemptsMade) => this.firstRetryMs() * 2 ** (attemptsMade - 1),
        },
      },
    );
    this.worker.on('error', (error) => {
      this.outages.lost(error);
    });
  }

  /**
   * Runs one try of `job` and writes its ending line (ADR 0130): done at `info`, a failed try that
   * runs again at `warn`, giving up (for good, or on the last try) at `error`; "started" at `debug`.
   * Each ending is counted in the work metrics as it is written (ADR 0144). A job failing on its
   * last try is reported to the admin's tracker (ADR 0127); one failing for good was explained
   * already (the version's file can't be read) and is not, nor is a try that runs again.
   */
  private async tryJob(job: Job<VersionJob>): Promise<void> {
    const { versionId } = job.data;
    const attempts = job.opts.attempts ?? 1;
    const fields = {
      queue: this.queue.names.queue,
      jobId: job.id ?? '',
      versionId,
      // Tries made before this one, so this is the try's number from 1.
      attempt: job.attemptsMade + 1,
    };
    const sinceStart = stopwatch();
    const took = (outcome: WorkOutcome) => {
      const durationMs = sinceStart();
      this.metrics.workEnded(fields.queue, outcome, durationMs);
      return { ...fields, durationMs };
    };
    this.logger.debug('Job started', fields);
    try {
      await this.run(versionId);
    } catch (error) {
      const forGood = error instanceof UnrecoverableError;
      const outcome = forGood
        ? 'Gave up for good'
        : `Try ${String(fields.attempt)} of ${String(attempts)} failed`;
      const line = `Could not ${this.queue.names.task} of version ${versionId}. ${outcome}: ${errorText(error)}`;
      if (forGood || fields.attempt >= attempts) this.logger.error(line, took('gave_up'));
      else this.logger.warn(line, took('retrying'));
      if (!forGood && fields.attempt >= attempts) {
        this.reports.report(error, { job: { queue: fields.queue, jobId: fields.jobId } });
      }
      throw error;
    }
    this.logger.log('Job done', took('done'));
  }
}
