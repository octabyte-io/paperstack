import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { QueueOutageLog } from '../queue/queue.module.js';
import { type VersionJob, type VersionJobNames, VersionJobs } from '../queue/version-jobs.js';
import { readsText } from './text-types.js';

/** The queue server's queue of versions waiting for their file text to be read; `file-texts` outside. */
export const TEXT_QUEUE = 'texts';

/** How lines, metrics and reports name text jobs. */
export const textJobNames: VersionJobNames = {
  logContext: 'File texts',
  task: 'read the file text',
  queue: 'file-texts',
};

/** Adds text jobs (`text-<versionId>`) to the queue. */
@Injectable()
export class TextJobs extends VersionJobs {
  constructor(@InjectQueue(TEXT_QUEUE) queue: Queue<VersionJob>, outages: QueueOutageLog) {
    super(queue, outages, {
      kind: 'text',
      appliesTo: readsText,
    });
  }
}
