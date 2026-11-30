import { randomBytes } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startTestWorker } from '../testing/test-worker.js';
import {
  openThumbnailQueue,
  runThumbnailJob,
  type ThumbnailQueue,
} from '../testing/thumbnail-queue.js';
import { addStoredVersion } from '../testing/thumbnails.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { testRedisUrl } from '../testing/valkey.js';

// Failed thumbnail and file-text jobs are kept 30 days, at most 10,000 per queue (ADR 0140), so
// Settings → System can list and retry them. BullMQ cleans up past either limit each time a job
// of the queue fails.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

const day = 24 * 60 * 60 * 1000;

describe('failed version jobs', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let queue: ThumbnailQueue;
  const valkey = new Redis(testRedisUrl());

  beforeAll(async () => {
    harness = await startUploadHarness();
    worker = await startTestWorker({ ...harness, logger: new RecordingLogger() });
    queue = openThumbnailQueue(harness.queuePrefix);
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    valkey.disconnect();
    await queue.close();
    await worker.close();
    await harness.stop();
  });

  /** The failed jobs' set, as BullMQ keeps it: job id by when it failed. */
  const failedSet = () => valkey.zrange(queue.toKey('failed'), '0', '-1');

  /** Puts `ids` in the failed set as failed `daysAgo` days ago. */
  async function plantFailed(ids: string[], daysAgo: number): Promise<void> {
    const at = Date.now() - daysAgo * day;
    for (let from = 0; from < ids.length; from += 1000) {
      const scored = ids.slice(from, from + 1000).flatMap((id) => [String(at), id]);
      await valkey.zadd(queue.toKey('failed'), ...scored);
    }
  }

  /** Has the worker fail a job of its own (a stored type that gets no thumbnail); answers its id. */
  async function failOne(): Promise<string> {
    const version = await addStoredVersion(harness, 'application/zip', randomBytes(64));
    await expect(runThumbnailJob(queue, version.versionId)).rejects.toThrow('failed');
    return `thumbnail-${version.versionId}`;
  }

  it('are kept 30 days, then cleaned up', async () => {
    await plantFailed(['older-than-30-days'], 31);
    await plantFailed(['younger-than-30-days'], 29);

    const failed = await failOne();

    expect((await failedSet()).sort()).toEqual([failed, 'younger-than-30-days'].sort());
  });

  it('are kept at most 10,000 per queue, the newest', async () => {
    const planted = Array.from({ length: 10_000 }, (_, n) => `planted-${String(n)}`);
    await plantFailed(planted, 1);

    const failed = await failOne();

    const kept = await failedSet();
    expect(kept).toHaveLength(10_000);
    expect(kept).toContain(failed);
  });
});
