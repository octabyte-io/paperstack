import { Inject, Injectable } from '@nestjs/common';
import { ErrorReporter } from '../error-reports/error-reporter.js';
import { QUEUE_PREFIX, QueueOutageLog } from '../queue/queue.module.js';
import { WorkMetrics } from '../metrics/work-metrics.js';
import { VersionWorker, type VersionWorkerOptions } from '../queue/version-worker.js';
import { THUMBNAIL_QUEUE, thumbnailJobNames } from './thumbnail-jobs.js';
import { ThumbnailMaker } from './thumbnail-maker.js';
import { ThumbnailTimings } from './thumbnail-timings.js';

/** Injection token of where the worker's queue server is and how many thumbnails it makes at once. */
export const THUMBNAIL_WORKER_OPTIONS = Symbol('ThumbnailWorkerOptions');

/** Takes thumbnail jobs off the queue and makes each version's thumbnail (see `VersionWorker`). */
@Injectable()
export class ThumbnailWorker extends VersionWorker {
  constructor(
    @Inject(THUMBNAIL_WORKER_OPTIONS) options: VersionWorkerOptions,
    @Inject(QUEUE_PREFIX) prefix: string,
    private readonly maker: ThumbnailMaker,
    private readonly timings: ThumbnailTimings,
    outages: QueueOutageLog,
    metrics: WorkMetrics,
    reports: ErrorReporter,
  ) {
    super(
      options,
      { name: THUMBNAIL_QUEUE, prefix, names: thumbnailJobNames },
      outages,
      metrics,
      reports,
    );
  }

  protected run(versionId: string): Promise<void> {
    return this.maker.make(versionId);
  }

  protected firstRetryMs(): number {
    return this.timings.firstRetryMs;
  }
}
