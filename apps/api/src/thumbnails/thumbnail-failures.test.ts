import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import {
  hugeHeaderPng,
  memoryHungryPng,
  realPdf,
  sidewaysJpg,
} from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { TestClock } from '../testing/test-clock.js';
import { readThumbnailColumns, startTestWorker } from '../testing/test-worker.js';
import {
  openThumbnailQueue,
  runThumbnailJob,
  type ThumbnailQueue,
} from '../testing/thumbnail-queue.js';
import { addStoredVersion, type StoredVersion } from '../testing/thumbnails.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { WatchedStorage } from '../testing/watched-storage.js';
import type { ThumbnailTimings } from './thumbnail-timings.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

describe('a thumbnail that fails', () => {
  let harness: Harness;
  let storage: WatchedStorage;
  let worker: RunningWorker;
  let queue: ThumbnailQueue;
  const logger = new RecordingLogger();
  const clock = new TestClock();
  // Real installs wait 30 s before the second try; here the tries follow each other quickly.
  const timings: ThumbnailTimings = { timeLimitMs: 30_000, firstRetryMs: 50 };

  beforeAll(async () => {
    harness = await startUploadHarness();
    storage = new WatchedStorage(harness.storageFolder);
    worker = await startTestWorker({ ...harness, storage, clock, timings, logger });
    queue = openThumbnailQueue(harness.queuePrefix);
  });

  beforeEach(async () => {
    await harness.reset();
    storage.unwatch();
    timings.timeLimitMs = 30_000;
    logger.entries.length = 0;
  });

  afterAll(async () => {
    await queue.close();
    await worker.close();
    await harness.stop();
  });

  /** Runs the version's job, which must fail, and answers how many tries it took. */
  async function triesOfFailedJob(versionId: string): Promise<number | undefined> {
    await expect(runThumbnailJob(queue, versionId)).rejects.toThrow('The thumbnail job failed');
    const job = await queue.getJob(`thumbnail-${versionId}`);
    return job?.attemptsMade;
  }

  /**
   * Runs the version's job and expects a lasting failure: one try only, the time of the failure on
   * the version and no thumbnail, and the reason in the worker log.
   */
  async function expectLastingFailure(version: StoredVersion, reason: RegExp): Promise<void> {
    expect(await triesOfFailedJob(version.versionId)).toBe(1);
    expect(await readThumbnailColumns(harness.databaseUrl, version.versionId)).toEqual({
      thumbnailKey: null,
      thumbnailFailedAt: clock.now(),
    });
    expect(await harness.storedKeys()).not.toContain(version.thumbnailKey);
    await expect
      .poll(() => logger.at('error'))
      .toEqual([expect.stringContaining(`version ${version.versionId}`)]);
    expect(logger.at('error')[0]).toMatch(reason);
  }

  it('gives up for good on a broken file after one try, and logs why', async () => {
    const version = await addStoredVersion(harness, 'image/png', randomBytes(2048));

    await expectLastingFailure(version, /unsupported image format/);
  });

  it('gives up for good on a file that only starts like a PDF, after one try', async () => {
    const version = await addStoredVersion(harness, 'application/pdf', realPdf(2048));

    await expectLastingFailure(version, /pdftoppm/);
  });

  it('refuses a picture whose header claims more than 100 million pixels', async () => {
    const version = await addStoredVersion(harness, 'image/png', await hugeHeaderPng());

    await expectLastingFailure(version, /pixel limit/);
  });

  it('stops making a thumbnail that takes longer than the time limit', async () => {
    timings.timeLimitMs = 1;
    const version = await addStoredVersion(harness, 'image/jpeg', await sidewaysJpg());

    await expectLastingFailure(version, /took longer than/);
  });

  it('gives up for good on a stored type that never gets a thumbnail', async () => {
    const version = await addStoredVersion(harness, 'application/zip', randomBytes(64));

    await expectLastingFailure(version, /application\/zip/);
  });

  it('gives up for good on a picture needing more memory than the cap, and goes on working', async () => {
    const hungry = await addStoredVersion(harness, 'image/png', memoryHungryPng());

    await expectLastingFailure(hungry, /memory/);

    const next = await addStoredVersion(harness, 'image/jpeg', await sidewaysJpg());
    await runThumbnailJob(queue, next.versionId);
    expect(await readThumbnailColumns(harness.databaseUrl, next.versionId)).toMatchObject({
      thumbnailKey: next.thumbnailKey,
    });
  });

  it('tries again when the stored file is missing at first, and makes the thumbnail once it is there', async () => {
    const version = await addStoredVersion(harness, 'image/jpeg');
    let reads = 0;
    storage.beforeDownload = async () => {
      reads++;
      if (reads === 2) await writeFile(version.filePath, await sidewaysJpg());
    };

    await runThumbnailJob(queue, version.versionId);

    expect(reads).toBe(2);
    expect(await readThumbnailColumns(harness.databaseUrl, version.versionId)).toEqual({
      thumbnailKey: version.thumbnailKey,
      thumbnailFailedAt: null,
    });
  });

  it('tries 5 times in all while storage is unreachable, then records nothing on the version', async () => {
    const version = await addStoredVersion(harness, 'image/jpeg', await sidewaysJpg());
    storage.beforeDownload = () => Promise.reject(new Error('connect ECONNREFUSED'));

    expect(await triesOfFailedJob(version.versionId)).toBe(5);
    expect(await readThumbnailColumns(harness.databaseUrl, version.versionId)).toEqual({
      thumbnailKey: null,
      thumbnailFailedAt: null,
    });
  });
});
