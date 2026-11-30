import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { asc, inArray } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { documentExports } from '../database/schema/index.js';
import { QUEUE_PREFIX, QueueOutageLog } from '../queue/queue.module.js';
import { QueueWorker } from '../queue/queue-worker.js';
import { ExportBuilder } from './export-builder.js';
import { EXPORT_QUEUE, type ExportJob, exportJobOptions, triesInAll } from './export-jobs.js';
import { ExportTimings } from './export-timings.js';

/** Injection token of where the worker's queue server is. */
export const EXPORT_WORKER_REDIS_URL = Symbol('ExportWorkerRedisUrl');

/** How long failed jobs are kept: 7 days, and at most 1,000 of them. */
const keepFailed = { age: 7 * 24 * 60 * 60, count: 1000 };

/**
 * Takes export jobs off the `exports` queue and builds each (ADR 0142): one at a time across the
 * whole install (the queue's own cap, kept in Valkey, holds however many workers run), in the order
 * they were started. A try that fails is tried again after a wait that doubles, and a job left by a
 * worker that crashed is taken up again once its lock runs out, each try building from scratch.
 * As it starts, it queues again every live export whose job the queue server lost.
 */
@Injectable()
export class ExportWorker extends QueueWorker<ExportJob> implements OnApplicationBootstrap {
  private readonly logger = new Logger('Exports');

  constructor(
    @Inject(EXPORT_WORKER_REDIS_URL) redisUrl: string,
    @Inject(QUEUE_PREFIX) private readonly prefix: string,
    private readonly builder: ExportBuilder,
    private readonly database: Database,
    private readonly timings: ExportTimings,
    outages: QueueOutageLog,
  ) {
    super(redisUrl, outages);
  }

  onApplicationBootstrap(): void {
    // Set in the background: while the queue server is down it waits, and the worker still starts.
    void this.prepareQueue();
    this.worker = new Worker<ExportJob>(
      EXPORT_QUEUE,
      async (job) => {
        await this.builder.build(job.data.exportId);
      },
      {
        connection: this.connection,
        prefix: this.prefix,
        concurrency: 1,
        removeOnComplete: { count: 0 },
        removeOnFail: keepFailed,
        // A crash leaves the export running; the builder counts that try and gives up after the last.
        maxStalledCount: triesInAll,
        settings: {
          backoffStrategy: (attemptsMade) => this.timings.firstRetryMs * 2 ** (attemptsMade - 1),
        },
      },
    );
    this.worker.on('error', (error) => {
      this.outages.lost(error);
    });
    this.worker.on('failed', (job, error) => {
      this.logger.error(
        `Could not build export ${job?.data.exportId ?? 'unknown'}: ${error.message}`,
      );
    });
  }

  /**
   * Lets at most one export job be worked at once, counted across every worker, then queues every
   * waiting or running export again, oldest first: one whose job is still there keeps it.
   */
  private async prepareQueue(): Promise<void> {
    const queue = new Queue<ExportJob>(EXPORT_QUEUE, {
      connection: this.connection,
      prefix: this.prefix,
    });
    queue.on('error', (error) => {
      this.outages.lost(error);
    });
    try {
      await queue.setGlobalConcurrency(1);
      const live = await this.database.db
        .select({ id: documentExports.id })
        .from(documentExports)
        .where(inArray(documentExports.state, ['waiting', 'running']))
        .orderBy(asc(documentExports.createdAt), asc(documentExports.id));
      for (const { id } of live) {
        await queue.add('export', { exportId: id }, exportJobOptions(id));
      }
    } catch (error) {
      this.logger.error(`Could not prepare the exports queue. ${String(error)}`);
    } finally {
      await queue.close().catch(() => undefined);
    }
  }
}
