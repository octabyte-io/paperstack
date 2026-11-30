import { sidewaysJpg } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { putInTrash } from '../testing/documents.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { readThumbnailColumns, startTestWorker } from '../testing/test-worker.js';
import { addStoredVersion } from '../testing/thumbnails.js';
import {
  openThumbnailQueue,
  runThumbnailJob,
  type ThumbnailQueue,
} from '../testing/thumbnail-queue.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { WatchedStorage } from '../testing/watched-storage.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** Puts a document straight into the database whose version 1 is a JPG, with no job queued. */
async function addJpgVersion(harness: Harness) {
  return addStoredVersion(harness, 'image/jpeg', await sidewaysJpg());
}

describe('a thumbnail job', () => {
  let harness: Harness;
  let storage: WatchedStorage;
  let worker: RunningWorker;
  let queue: ThumbnailQueue;

  beforeAll(async () => {
    harness = await startUploadHarness();
    storage = new WatchedStorage(harness.storageFolder);
    worker = await startTestWorker({ ...harness, storage });
    queue = openThumbnailQueue(harness.queuePrefix);
  });

  beforeEach(async () => {
    await harness.reset();
    storage.unwatch();
  });

  afterAll(async () => {
    await queue.close();
    await worker.close();
    await harness.stop();
  });

  it('still makes the picture of a document in the trash', async () => {
    const version = await addJpgVersion(harness);
    await putInTrash(harness.databaseUrl, [version.documentId], harness.owner, '2026-10-01');

    await runThumbnailJob(queue, version.versionId);

    expect(await readThumbnailColumns(harness.databaseUrl, version.versionId)).toEqual({
      thumbnailKey: version.thumbnailKey,
      thumbnailFailedAt: null,
    });
    expect(await harness.storedKeys()).toContain(version.thumbnailKey);
  });

  it('does nothing again for a version that already has its thumbnail', async () => {
    const version = await addJpgVersion(harness);
    await runThumbnailJob(queue, version.versionId);
    let readAgain = false;
    storage.beforeDownload = () => {
      readAgain = true;
      return Promise.resolve();
    };

    await runThumbnailJob(queue, version.versionId);

    expect(readAgain).toBe(false);
    expect(await readThumbnailColumns(harness.databaseUrl, version.versionId)).toMatchObject({
      thumbnailKey: version.thumbnailKey,
    });
  });

  it('does nothing for a version whose thumbnail failed for good', async () => {
    const version = await addJpgVersion(harness);
    await harness.sql(
      `update document_versions set thumbnail_failed_at = '2026-10-01T00:00:00Z' where id = $1`,
      [version.versionId],
    );

    await runThumbnailJob(queue, version.versionId);

    expect(await readThumbnailColumns(harness.databaseUrl, version.versionId)).toEqual({
      thumbnailKey: null,
      thumbnailFailedAt: new Date('2026-10-01T00:00:00Z'),
    });
    expect(await harness.storedKeys()).not.toContain(version.thumbnailKey);
  });

  it('finishes quietly when the version is gone', async () => {
    await expect(
      runThumbnailJob(queue, '01900000-0000-7000-8000-000000000000'),
    ).resolves.toBeUndefined();
  });

  it('deletes the picture it saved when the version vanished before it was recorded', async () => {
    const version = await addJpgVersion(harness);
    storage.afterUpload = async (key) => {
      if (key !== version.thumbnailKey) return;
      await harness.sql('delete from document_versions where id = $1', [version.versionId]);
    };

    await runThumbnailJob(queue, version.versionId);

    expect(await harness.storedKeys()).not.toContain(version.thumbnailKey);
  });
});

describe('the worker', () => {
  let harness: Harness;
  let storage: WatchedStorage;
  let worker: RunningWorker;
  let queue: ThumbnailQueue;

  beforeAll(async () => {
    harness = await startUploadHarness();
    storage = new WatchedStorage(harness.storageFolder);
    worker = await startTestWorker({ ...harness, storage, env: { THUMBNAIL_CONCURRENCY: '3' } });
    queue = openThumbnailQueue(harness.queuePrefix);
  });

  afterAll(async () => {
    await queue.close();
    await worker.close();
    await harness.stop();
  });

  it('makes THUMBNAIL_CONCURRENCY thumbnails at once', async () => {
    const versions = [];
    for (let n = 0; n < 4; n++) versions.push(await addJpgVersion(harness));
    const reading = new Set<string>();
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    storage.beforeDownload = async (key) => {
      reading.add(key);
      await released;
    };

    const jobs = Promise.all(versions.map((version) => runThumbnailJob(queue, version.versionId)));
    await expect.poll(() => reading.size).toBe(3);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(reading.size).toBe(3);
    release();
    await jobs;

    expect(reading.size).toBe(4);
  });

  it('answers "ok" on its health address while connected to the queue server', async () => {
    const response = await fetch(worker.healthUrl);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe('ok');
  });
});

describe('the worker while the queue server is unreachable', () => {
  let harness: Harness;
  let worker: RunningWorker;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness();
    // Nothing listens on port 1, so every connection is refused; the worker keeps trying.
    worker = await startTestWorker({
      ...harness,
      logger,
      env: { REDIS_URL: 'redis://127.0.0.1:1' },
    });
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  it(
    'keeps trying, logs the lost connection once, and its health address answers 503',
    { timeout: 40_000 },
    async () => {
      // On a busy machine the first refused connection can take a while to be noticed and logged.
      await vi.waitFor(
        () => {
          expect(logger.at('error')).toEqual([
            expect.stringContaining('Lost the connection to the queue server.'),
          ]);
        },
        // Longer than the queue client's own 10 s connect timeout.
        { timeout: 25_000, interval: 100 },
      );
      const response = await fetch(worker.healthUrl);

      expect(response.status).toBe(503);
      expect(logger.at('error')).toHaveLength(1);
    },
  );
});
