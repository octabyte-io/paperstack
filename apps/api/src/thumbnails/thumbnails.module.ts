import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QueueBasicsModule } from '../queue/queue.module.js';
import { THUMBNAIL_QUEUE, ThumbnailJobs } from './thumbnail-jobs.js';

/**
 * Thumbnails: queuing each version's thumbnail for the worker to make, on the queue connection of
 * `QueueModule`.
 */
@Module({
  imports: [QueueBasicsModule, BullModule.registerQueue({ name: THUMBNAIL_QUEUE })],
  providers: [ThumbnailJobs],
  exports: [ThumbnailJobs],
})
export class ThumbnailsModule {}
