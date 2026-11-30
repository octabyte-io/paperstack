import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QueueBasicsModule } from '../queue/queue.module.js';
import { TEXT_QUEUE, TextJobs } from './text-jobs.js';

/**
 * File texts: queuing each version's file text for the worker to read, on the queue connection of
 * `QueueModule` (ADR 0027).
 */
@Module({
  imports: [QueueBasicsModule, BullModule.registerQueue({ name: TEXT_QUEUE })],
  providers: [TextJobs],
  exports: [TextJobs],
})
export class FileTextsModule {}
