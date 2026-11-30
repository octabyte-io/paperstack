import { type DynamicModule, Module } from '@nestjs/common';
import { QueueBasicsModule } from '../queue/queue.module.js';
import { SightModule } from '../sight/sight.module.js';
import { ExportEmails } from './export-emails.js';
import { EXPORT_QUEUE_REDIS_URL, ExportJobs } from './export-jobs.js';
import { ExportsController } from './exports.controller.js';
import { ExportsService } from './exports.service.js';

/**
 * Exports in the api (ADR 0142): starting, listing, reading and downloading a person's own
 * exports, queuing each for the worker on the queue server at `redisUrl`, and emailing each
 * starter once their export is ready or failed.
 */
@Module({})
export class ExportsModule {
  static forRoot(redisUrl: string): DynamicModule {
    return {
      module: ExportsModule,
      imports: [QueueBasicsModule, SightModule],
      controllers: [ExportsController],
      providers: [
        { provide: EXPORT_QUEUE_REDIS_URL, useValue: redisUrl },
        ExportJobs,
        ExportsService,
        ExportEmails,
      ],
    };
  }
}
