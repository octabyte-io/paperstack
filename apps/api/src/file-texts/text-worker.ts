import { Inject, Injectable } from '@nestjs/common';
import { ErrorReporter } from '../error-reports/error-reporter.js';
import { QUEUE_PREFIX, QueueOutageLog } from '../queue/queue.module.js';
import { WorkMetrics } from '../metrics/work-metrics.js';
import { VersionWorker, type VersionWorkerOptions } from '../queue/version-worker.js';
import { FileTextReader } from './file-text-reader.js';
import { TEXT_QUEUE, textJobNames } from './text-jobs.js';
import { TextReadLimits } from './text-read-limits.js';

/** Injection token of where the worker's queue server is and how many texts it reads at once. */
export const TEXT_WORKER_OPTIONS = Symbol('TextWorkerOptions');

/** Takes text jobs off the queue and reads each version's file text (see `VersionWorker`). */
@Injectable()
export class TextWorker extends VersionWorker {
  constructor(
    @Inject(TEXT_WORKER_OPTIONS) options: VersionWorkerOptions,
    @Inject(QUEUE_PREFIX) prefix: string,
    private readonly reader: FileTextReader,
    private readonly limits: TextReadLimits,
    outages: QueueOutageLog,
    metrics: WorkMetrics,
    reports: ErrorReporter,
  ) {
    super(options, { name: TEXT_QUEUE, prefix, names: textJobNames }, outages, metrics, reports);
  }

  protected run(versionId: string): Promise<void> {
    return this.reader.read(versionId);
  }

  protected firstRetryMs(): number {
    return this.limits.firstRetryMs;
  }
}
