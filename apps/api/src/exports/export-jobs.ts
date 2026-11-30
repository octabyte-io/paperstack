import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { type JobsOptions, Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { QUEUE_PREFIX } from '../queue/queue.module.js';

// The `exports` queue (ADR 0142): a job carries only its export's id, which is also its job id, so
// an export is never queued twice. The `exports` row is the record; the job only says which export
// to build next.

/** The queue of exports waiting to be built. */
export const EXPORT_QUEUE = 'exports';

/** Injection token of the queue server's address, for the api's own connection to the queue. */
export const EXPORT_QUEUE_REDIS_URL = Symbol('ExportQueueRedisUrl');

/** What one export job carries: the export, and nothing else (the worker reads the rest). */
export interface ExportJob {
  exportId: string;
}

/**
 * The Postgres channel the worker tells each time an export becomes ready or failed (no payload:
 * the api looks for the exports whose starter it has not told yet).
 */
export const exportsOverChannel = 'exports_over';

/** How many times an export is built at most, each from scratch from a new frozen moment (ADR 0142). */
export const triesInAll = 3;

/** The backoff type of export jobs, whose waits the worker works out (see `ExportWorker`). */
const exportRetryBackoff = 'export-retry';

/**
 * How every export job is added: as its export's id, so an export is never queued twice, tried
 * {@link triesInAll} times in all with the worker's waits between tries.
 */
export const exportJobOptions = (exportId: string): JobsOptions => ({
  jobId: exportId,
  attempts: triesInAll,
  backoff: { type: exportRetryBackoff },
  removeOnComplete: true,
  removeOnFail: 1000,
});

/** Adds exports to the `exports` queue, in the order they are started. */
@Injectable()
export class ExportJobs implements OnModuleDestroy {
  private readonly logger = new Logger('Exports');
  private readonly connection: Redis;
  private readonly queue: Queue<ExportJob>;

  constructor(
    @Inject(EXPORT_QUEUE_REDIS_URL) redisUrl: string,
    @Inject(QUEUE_PREFIX) prefix: string,
  ) {
    // Gives up after one reconnect attempt while Valkey is down, so a start never hangs on it.
    this.connection = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
    this.connection.on('error', () => undefined);
    this.queue = new Queue<ExportJob>(EXPORT_QUEUE, { connection: this.connection, prefix });
    this.queue.on('error', () => undefined);
  }

  /**
   * Queues export `exportId` behind every export started before it. While Valkey can't be reached
   * the export stays waiting, saved, and the failure is only logged.
   */
  async add(exportId: string): Promise<void> {
    try {
      await this.queue.add('export', { exportId }, exportJobOptions(exportId));
    } catch (error) {
      this.logger.error(`Could not queue export ${exportId}. ${String(error)}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
