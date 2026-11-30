import { type DynamicModule, Module } from '@nestjs/common';
import { QueueBasicsModule } from '../queue/queue.module.js';
import { CoreQueues, SYSTEM_QUEUE_REDIS_URL } from './core-queues.js';
import { FailedDeliveries } from './failed-deliveries.js';
import { FailedQueueItems } from './failed-queue-items.js';
import { QueueMetrics } from './queue-metrics.js';
import { SystemController } from './system.controller.js';
import { SystemService } from './system.service.js';

/**
 * Settings → System in the api (ADR 0140): the install's background work right now, read from the
 * queue server at `redisUrl`, the database and each plugin's job runs, and the failed thumbnails and
 * file texts and event deliveries with their Retry; and the api's queue metrics, read the same way.
 */
@Module({})
export class SystemModule {
  static forRoot(redisUrl: string): DynamicModule {
    return {
      module: SystemModule,
      imports: [QueueBasicsModule],
      controllers: [SystemController],
      providers: [
        { provide: SYSTEM_QUEUE_REDIS_URL, useValue: redisUrl },
        CoreQueues,
        SystemService,
        FailedQueueItems,
        FailedDeliveries,
        QueueMetrics,
      ],
    };
  }
}
