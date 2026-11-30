import type { OnApplicationShutdown } from '@nestjs/common';
import type { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { QueueOutageLog } from './queue.module.js';

/**
 * The status of the connection a worker blocks on while it waits for jobs, or none while it has
 * never reached the queue server (its client only comes once it has).
 */
async function blockingStatus(worker: Worker): Promise<string | undefined> {
  const blocking = worker.backend.blockingConnection;
  if (!blocking) return undefined;
  // A client already there wins the race against the `undefined` after it; one that failed counts
  // as none.
  const client = await Promise.race([blocking.client, Promise.resolve(undefined)]).catch(
    () => undefined,
  );
  return client?.status;
}

/**
 * Closes `worker`, which works on `connection`: lets its running jobs finish while it reaches the
 * queue server on both `connection` and the connection it blocks on waiting for jobs, else closes
 * at once, a running job left to be tried again once its lock runs out. A blocking connection
 * still waiting to reconnect after an outage counts as not reaching it: told to end then, it drops
 * its next try and never ends, so a close waiting for it would hang for ever (and so would
 * `docker compose stop`).
 */
export async function closeWorker(worker: Worker, connection: Redis): Promise<void> {
  const reaches = connection.status === 'ready' && (await blockingStatus(worker)) === 'ready';
  await worker.close(!reaches);
}

/**
 * What every worker taking jobs off one of PaperStack's own queues shares: a connection that waits
 * for the queue server however long it is down, reconnecting with growing waits and reporting
 * outages to the log, never crashing the worker; and a stop that lets a running job finish.
 */
export abstract class QueueWorker<Data> implements OnApplicationShutdown {
  protected readonly connection: Redis;
  protected worker: Worker<Data> | undefined;

  constructor(
    redisUrl: string,
    protected readonly outages: QueueOutageLog,
  ) {
    // No limit on retries: a command waits until the server is back rather than failing.
    this.connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    this.connection.on('error', (error) => {
      outages.lost(error);
    });
    this.connection.on('ready', () => {
      outages.back();
    });
  }

  /** Whether the worker is connected to the queue server right now. */
  get connected(): boolean {
    return this.connection.status === 'ready';
  }

  /**
   * Lets a running job finish, then disconnects from the queue server; while the server can't be
   * reached it stops at once (see {@link closeWorker}).
   */
  async stop(): Promise<void> {
    if (this.worker) await closeWorker(this.worker, this.connection);
    this.worker = undefined;
    this.connection.disconnect();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }
}
