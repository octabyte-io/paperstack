import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { QueueOutageLog } from '../queue/queue.module.js';
import { type VersionJob, type VersionJobNames, VersionJobs } from '../queue/version-jobs.js';
import { supportsThumbnail } from './thumbnail-types.js';

/** The queue of versions waiting for their thumbnail. */
export const THUMBNAIL_QUEUE = 'thumbnails';

/** How lines, metrics and reports name thumbnail jobs. */
export const thumbnailJobNames: VersionJobNames = {
  logContext: 'Thumbnails',
  task: 'make the thumbnail',
  queue: 'thumbnails',
};

/** Adds thumbnail jobs (`thumbnail-<versionId>`) to the queue. */
@Injectable()
export class ThumbnailJobs extends VersionJobs {
  constructor(@InjectQueue(THUMBNAIL_QUEUE) queue: Queue<VersionJob>, outages: QueueOutageLog) {
    super(queue, outages, {
      kind: 'thumbnail',
      appliesTo: supportsThumbnail,
    });
  }
}
