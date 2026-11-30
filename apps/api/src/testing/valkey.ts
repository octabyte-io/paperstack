import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { GenericContainer, Wait } from 'testcontainers';
import { inject } from 'vitest';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The run's test Valkey, as a `redis://` address. */
    testRedisUrl: string;
  }
}

/** The one pinned Valkey image; install, dev and api tests all use this tag (a test checks both compose files). */
export const valkeyImage = 'valkey/valkey:9-alpine';

const port = 6379;

/**
 * Vitest global setup: one throwaway Valkey for the whole test run (never the developer's), stopped
 * when the run ends. Test files keep their queue keys apart with `testQueuePrefix`.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const container = await new GenericContainer(valkeyImage)
    .withCommand(['valkey-server', '--maxmemory-policy', 'noeviction'])
    .withExposedPorts(port)
    .withWaitStrategy(Wait.forLogMessage('Ready to accept connections'))
    .start();
  project.provide(
    'testRedisUrl',
    `redis://${container.getHost()}:${String(container.getMappedPort(port))}`,
  );
  return async () => {
    await container.stop();
  };
}

/** The address of the run's test Valkey. */
export function testRedisUrl(): string {
  return inject('testRedisUrl');
}

/** A queue key prefix of its own, so one test file never sees another's jobs. */
export function testQueuePrefix(): string {
  return `paperstack-test-${randomUUID()}`;
}

/** A count key prefix of its own, so one test api never sees another's counts. */
export function testCountPrefix(): string {
  return `paperstack-test-counts-${randomUUID()}`;
}

/** Every value of the key `key` of type `type`, as text. */
async function valuesOf(valkey: Redis, key: string, type: string): Promise<unknown> {
  if (type === 'string') return valkey.get(key);
  if (type === 'list') return valkey.lrange(key, 0, -1);
  if (type === 'hash') return valkey.hgetall(key);
  if (type === 'set') return valkey.smembers(key);
  if (type === 'zset') return valkey.zrange(key, '0', '-1', 'WITHSCORES');
  if (type === 'stream') return valkey.xrange(key, '-', '+');
  return `(a ${type} key)`;
}

/**
 * Everything the run's test Valkey holds now, every test file's keys included: each key's name and
 * all its values, read by its type, as one text to search.
 */
export async function everythingInValkey(): Promise<string> {
  const valkey = new Redis(testRedisUrl());
  try {
    const keys: string[] = [];
    for await (const found of valkey.scanStream({ count: 1000 })) keys.push(...(found as string[]));
    const lines = await Promise.all(
      keys.map(async (key) =>
        JSON.stringify([key, await valuesOf(valkey, key, await valkey.type(key))]),
      ),
    );
    return lines.join('\n');
  } finally {
    valkey.disconnect();
  }
}
