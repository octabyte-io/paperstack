import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { testQueuePrefix, testRedisUrl } from '../testing/valkey.js';
import { timed } from '../testing/valkey-gate.js';
import { closeWorker } from './queue-worker.js';

// A worker blocks on a connection of its own while it waits for jobs. Cut off by an outage, that
// connection waits before trying again, and may still be waiting once the main one is back: the
// worker's close must not wait for it then, or the worker (and `docker compose stop`) hangs.

const valkey = new Redis(testRedisUrl());
const opened: Redis[] = [];
afterEach(() => {
  for (const connection of opened.splice(0)) connection.disconnect();
});
afterAll(() => {
  valkey.disconnect();
});

/** A worker on queue `name`, idle, on a connection that waits a minute between tries. */
async function idleWorker(name: string, prefix: string) {
  const connection = new Redis(testRedisUrl(), {
    maxRetriesPerRequest: null,
    retryStrategy: () => 60_000,
  });
  opened.push(connection);
  const worker = new Worker(name, () => Promise.resolve(), { connection, prefix });
  worker.on('error', () => undefined);
  await worker.waitUntilReady();
  return { worker, connection };
}

/** Cuts off (only) the connection the worker of queue `name` under `prefix` blocks on. */
async function cutBlockingConnection(name: string, prefix: string) {
  const blockingName = `${prefix}:${Buffer.from(name).toString('base64')}`;
  const id = await vi.waitFor(
    async () => {
      const line = String(await valkey.client('LIST'))
        .split('\n')
        .find((each) => each.includes(` name=${blockingName} `));
      const found = /\bid=(\d+)/u.exec(line ?? '')?.[1];
      expect(found).toBeDefined();
      return String(found);
    },
    { timeout: 10_000, interval: 50 },
  );
  await valkey.client('KILL', 'ID', id);
}

describe('closing a queue worker', () => {
  it('ends at once while its blocking connection waits to reconnect after an outage', async () => {
    const name = 'close-check';
    const prefix = testQueuePrefix();
    const { worker, connection } = await idleWorker(name, prefix);
    await cutBlockingConnection(name, prefix);
    const blocking = await worker.backend.blockingConnection?.client;
    await vi.waitFor(() => {
      expect(blocking?.status).toBe('reconnecting');
    });
    await vi.waitFor(() => {
      expect(connection.status).toBe('ready');
    });

    const { took } = await timed(() => closeWorker(worker, connection));

    expect(took).toBeLessThan(5000);
  });

  it('lets a running job finish while the queue server is reached', async () => {
    const name = 'close-running';
    const prefix = testQueuePrefix();
    const connection = new Redis(testRedisUrl(), { maxRetriesPerRequest: null });
    opened.push(connection);
    let finish: () => void = () => undefined;
    const finished: string[] = [];
    const worker = new Worker(
      name,
      async (job) => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        finished.push(String(job.id));
      },
      { connection, prefix },
    );
    worker.on('error', () => undefined);
    const started = new Promise((resolve) => worker.once('active', resolve));
    const queue = new Queue(name, { connection, prefix });
    const job = await queue.add('one', {});
    await started;

    const closing = closeWorker(worker, connection);
    setTimeout(() => {
      finish();
    }, 300);
    await closing;
    await queue.close();

    expect(finished).toEqual([job.id]);
  });
});
