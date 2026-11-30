import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

/** The prefix every queue key of the install starts with (the api's own `QUEUE_PREFIX`). */
const installPrefix = 'paperstack';

/**
 * Empties the waiting (and delayed) jobs of every queue on the Valkey at `redisUrl` whose keys
 * start with `prefix` (ADR 0147): they point at rows of the database a restore replaces, and the
 * catch-ups after the restart queue again what the restored one needs.
 */
export async function emptyWaitingJobs(redisUrl: string, prefix = installPrefix): Promise<void> {
  const valkey = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const names = new Set<string>();
  try {
    for await (const keys of valkey.scanStream({ match: `${prefix}:*:meta`, count: 1000 })) {
      for (const key of keys as string[]) names.add(key.slice(prefix.length + 1, -':meta'.length));
    }
  } finally {
    valkey.disconnect();
  }
  for (const name of names) {
    const queue = new Queue(name, { prefix, connection: { url: redisUrl } });
    try {
      await queue.drain(true);
    } finally {
      await queue.close();
    }
  }
}
