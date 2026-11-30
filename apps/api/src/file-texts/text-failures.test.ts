import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { lockedPdf, realPdf, textFile } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { putInTrash } from '../testing/documents.js';
import {
  fileTextHas,
  openTextQueue,
  putFileText,
  readFileText,
  runTextJob,
} from '../testing/file-texts.js';
import { expectPoppler } from '../testing/poppler.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { TestClock } from '../testing/test-clock.js';
import { startTestWorker } from '../testing/test-worker.js';
import { addStoredVersion } from '../testing/thumbnails.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import type { VersionQueue } from '../testing/version-queue.js';
import { WatchedStorage } from '../testing/watched-storage.js';
import type { TextReadLimits } from './text-read-limits.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

// Without Poppler this whole file fails, saying what to install; it is never skipped.
await expectPoppler();

describe('reading a file text that fails, or has nothing to do', () => {
  let harness: Harness;
  let storage: WatchedStorage;
  let worker: RunningWorker;
  let queue: VersionQueue;
  const logger = new RecordingLogger();
  const clock = new TestClock();
  // Real installs wait 30 s before the second try; here the tries follow each other quickly.
  const limits: TextReadLimits = {
    timeLimitMs: 60_000,
    outputCapBytes: 10 * 1024 * 1024,
    firstRetryMs: 50,
  };

  beforeAll(async () => {
    harness = await startUploadHarness();
    storage = new WatchedStorage(harness.storageFolder);
    worker = await startTestWorker({ ...harness, storage, clock, textLimits: limits, logger });
    queue = openTextQueue(harness.queuePrefix);
  });

  beforeEach(async () => {
    await harness.reset();
    storage.unwatch();
    limits.timeLimitMs = 60_000;
    logger.entries.length = 0;
  });

  afterAll(async () => {
    await queue.close();
    await worker.close();
    await harness.stop();
  });

  /** Runs the version's job, which must fail, and answers how many tries it took. */
  async function triesOfFailedJob(versionId: string): Promise<number | undefined> {
    await expect(runTextJob(queue, versionId)).rejects.toThrow('The text job failed');
    return (await queue.getJob(`text-${versionId}`))?.attemptsMade;
  }

  /**
   * Runs the version's job and expects a lasting failure: one try only, a failed row with no text,
   * and the reason in the worker log.
   */
  async function expectLastingFailure(versionId: string, reason: RegExp): Promise<void> {
    expect(await triesOfFailedJob(versionId)).toBe(1);
    expect(await readFileText(harness.databaseUrl, versionId)).toEqual({
      body: '',
      failedAt: clock.now(),
      cut: false,
      indexesBody: null,
    });
    await expect
      .poll(() => logger.at('error'))
      .toEqual([expect.stringContaining(`version ${versionId}`)]);
    expect(logger.at('error')[0]).toMatch(reason);
  }

  it.each([
    ['garbage', () => randomBytes(4096)],
    ['a file that only starts like a PDF', () => realPdf(4096)],
  ])('gives up for good on a broken PDF (%s) after one try', async (_, file) => {
    const { versionId } = await addStoredVersion(harness, 'application/pdf', file());

    await expectLastingFailure(versionId, /pdftotext could not read the PDF/);
  });

  it('gives up for good on a password-locked PDF after one try', async () => {
    const { versionId } = await addStoredVersion(harness, 'application/pdf', lockedPdf());

    await expectLastingFailure(versionId, /password/);
  });

  it('stops reading a file that takes longer than the time limit', async () => {
    limits.timeLimitMs = 1;
    const { versionId } = await addStoredVersion(harness, 'text/plain', textFile('txt'));

    await expectLastingFailure(versionId, /took longer than/);
  });

  it('gives up for good on a stored type whose text is not read', async () => {
    const { versionId } = await addStoredVersion(harness, 'application/zip', randomBytes(64));

    await expectLastingFailure(versionId, /application\/zip/);
  });

  it('tries again when the stored file is missing at first, and reads it once it is there', async () => {
    const version = await addStoredVersion(harness, 'text/plain');
    let reads = 0;
    storage.beforeDownload = async () => {
      reads++;
      if (reads === 2) await writeFile(version.filePath, textFile('txt'));
    };

    await runTextJob(queue, version.versionId);

    expect(reads).toBe(2);
    expect(await fileTextHas(harness.databaseUrl, version.versionId, 'plumber')).toBe(true);
  });

  it('tries 5 times in all while storage is unreachable, then saves nothing', async () => {
    const { versionId } = await addStoredVersion(harness, 'text/plain', textFile('txt'));
    storage.beforeDownload = () => Promise.reject(new Error('connect ECONNREFUSED'));

    expect(await triesOfFailedJob(versionId)).toBe(5);
    expect(await readFileText(harness.databaseUrl, versionId)).toBeUndefined();
  });

  it('finishes quietly when the version is gone', async () => {
    await runTextJob(queue, '01900000-0000-7000-8000-000000000000');

    expect(logger.at('error')).toEqual([]);
  });

  it('finishes quietly, reading nothing, when the version has its file text already', async () => {
    const { versionId } = await addStoredVersion(harness, 'text/plain', textFile('txt'));
    await putFileText(harness.databaseUrl, versionId, 'Already read');

    await runTextJob(queue, versionId);

    expect(storage.bytesRead).toBe(0);
    expect((await readFileText(harness.databaseUrl, versionId))?.body).toBe('Already read');
  });

  it('still reads the file text of a document in the trash', async () => {
    const { documentId, versionId } = await addStoredVersion(
      harness,
      'text/plain',
      textFile('txt'),
    );
    await putInTrash(harness.databaseUrl, [documentId], harness.owner, '2026-10-01T12:00:00Z');

    await runTextJob(queue, versionId);

    expect(await fileTextHas(harness.databaseUrl, versionId, 'plumber')).toBe(true);
  });
});
