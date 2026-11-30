import { Worker } from 'bullmq';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VersionJob } from '../queue/version-jobs.js';
import type { RunningWorker } from '../start-worker.js';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { openTextQueue, putFileText } from '../testing/file-texts.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { failVersionJob } from '../testing/failed-jobs.js';
import { startTestWorker } from '../testing/test-worker.js';
import { moveAsNextVersion } from '../testing/thumbnails.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { testRedisUrl } from '../testing/valkey.js';
import { startValkeyGate } from '../testing/valkey-gate.js';
import type { VersionQueue } from '../testing/version-queue.js';
import { addVersionJob } from '../queue/version-jobs.js';
import { TEXT_QUEUE } from './text-jobs.js';
import { textTypes } from './text-types.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

const fifteenMinutes = 15 * 60 * 1000;

describe('the text catch-up', () => {
  let harness: Harness;
  let queue: VersionQueue;
  const logger = new RecordingLogger();
  const workers: RunningWorker[] = [];

  beforeAll(async () => {
    harness = await startUploadHarness();
    queue = openTextQueue(harness.queuePrefix);
  });

  beforeEach(async () => {
    await harness.reset();
    await queue.obliterate({ force: true });
    logger.entries.length = 0;
  });

  afterEach(async () => {
    for (const worker of workers.splice(0)) await worker.close();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await queue.close();
    await harness.stop();
  });

  /**
   * Starts a worker that only runs the catch-ups (its start-up runs are done once this returns) and
   * takes no jobs, so what it queued stays in the queue to be read.
   */
  async function startCatchUp(catchUpLimit = 500): Promise<void> {
    workers.push(await startTestWorker({ ...harness, logger, catchUpLimit, takesNoJobs: true }));
  }

  /** The versions with a text job in the queue, whatever its state, sorted. */
  async function queuedVersions(): Promise<string[]> {
    const jobs = await queue.getJobs(['waiting', 'prioritized', 'delayed', 'active', 'failed']);
    return jobs.map((job) => job.data.versionId).sort();
  }

  /** Adds one document in use, created at `createdAt`, and answers its version 1's id. */
  async function addVersion(createdAt = '2026-10-01T00:00:00Z', mimeType = 'text/plain') {
    const [documentId = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1, createdAt);
    const [row] = await harness.sql(
      'update document_versions set mime_type = $2 where document_id = $1 returning id::text',
      [documentId, mimeType],
    );
    return { documentId, versionId: String(row?.id) };
  }

  /** The log lines of the text catch-up. */
  const catchUpLines = () => logger.at('log').filter((line) => line.startsWith('Text catch-up'));

  it('queues only the current versions of documents in use whose text is not read yet', async () => {
    const plain = await addVersion();
    const twoVersions = await addVersion();
    const second = await addVersion();
    await moveAsNextVersion(harness, twoVersions.documentId, second.documentId);
    const [current] = await harness.sql(
      'select id::text from document_versions where document_id = $1 and version_number = 2',
      [twoVersions.documentId],
    );
    const readCurrent = await addVersion();
    const readSecond = await addVersion();
    await moveAsNextVersion(harness, readCurrent.documentId, readSecond.documentId);
    const [readCurrentVersion] = await harness.sql(
      'select id::text from document_versions where document_id = $1 and version_number = 2',
      [readCurrent.documentId],
    );
    await putFileText(harness.databaseUrl, String(readCurrentVersion?.id), 'already read');
    const trashed = await addVersion();
    await putInTrash(harness.databaseUrl, [trashed.documentId], harness.owner, '2026-10-02');
    await addVersion(undefined, 'application/zip');
    await addVersion(undefined, 'image/png');
    const read = await addVersion();
    await putFileText(harness.databaseUrl, read.versionId, 'already read');
    const failed = await addVersion();
    await harness.sql(
      `insert into document_version_texts (version_id, source, organization_id, config, body, failed_at)
       select id, 'file', $2, 'public.search_words', '', now() from document_versions where id = $1`,
      [failed.versionId, harness.owner.organizationId],
    );

    await startCatchUp();

    expect(await queuedVersions()).toEqual([plain.versionId, String(current?.id)].sort());
  });

  it('queues every stored type whose text is read', async () => {
    const added = [];
    for (const mimeType of textTypes) added.push((await addVersion(undefined, mimeType)).versionId);

    await startCatchUp();

    expect(await queuedVersions()).toEqual(added.sort());
  });

  it.each(['message/rfc822', 'text/html'])(
    'queues a %s file by its stored type, though its uploads are not allowed now',
    async (mimeType) => {
      // Seeded by SQL into an organization whose upload setting does not allow it (the default).
      const stored = await addVersion(undefined, mimeType);

      await startCatchUp();

      expect(await queuedVersions()).toEqual([stored.versionId]);
    },
  );

  it('picks a document restored from the trash on its next run', async () => {
    const trashed = await addVersion();
    await putInTrash(harness.databaseUrl, [trashed.documentId], harness.owner, '2026-10-02');
    await startCatchUp();
    expect(await queuedVersions()).toEqual([]);

    await harness.sql('update documents set deleted_at = null, deleted_by = null where id = $1', [
      trashed.documentId,
    ]);
    await startCatchUp();

    expect(await queuedVersions()).toEqual([trashed.versionId]);
  });

  it('skips a version whose failed job is still kept, and queues it once that job is cleaned up', async () => {
    const passing = await addVersion();
    await failVersionJob(harness.queuePrefix, 'text', passing.versionId, { tries: 5 });

    await startCatchUp();
    expect(await queue.getJobState(`text-${passing.versionId}`)).toBe('failed');

    await queue.remove(`text-${passing.versionId}`);
    await startCatchUp();
    expect(await queue.getJobState(`text-${passing.versionId}`)).toBe('prioritized');
  });

  it('queues the newest documents first, at most the limit per run', async () => {
    await addVersion('2026-01-01T00:00:00Z');
    const newest = await addVersion('2026-03-01T00:00:00Z');
    const middle = await addVersion('2026-02-01T00:00:00Z');

    await startCatchUp(2);

    expect(await queuedVersions()).toEqual([newest.versionId, middle.versionId].sort());
  });

  it('lets a fresh upload go ahead of the backlog', async () => {
    await addVersion();
    await startCatchUp();
    const upload = '01900000-0000-7000-8000-000000000001';
    await addVersionJob(queue, 'text', upload);

    const taker = new Worker<VersionJob>(TEXT_QUEUE, null, {
      connection: { url: testRedisUrl() },
      prefix: harness.queuePrefix,
    });
    try {
      const next = await taker.getNextJob('test-token');
      expect(next.data.versionId).toBe(upload);
    } finally {
      await taker.close(true);
    }
  });

  it('adds nothing again on a second run or a second worker, and logs only what it queued', async () => {
    const one = await addVersion('2026-01-01T00:00:00Z');
    const two = await addVersion('2026-02-01T00:00:00Z');

    await startCatchUp();
    const queuedAt = (await queue.getJobs(['prioritized'])).map((job) => job.timestamp).sort();
    await startCatchUp();
    await startCatchUp();

    expect(await queuedVersions()).toEqual([one.versionId, two.versionId].sort());
    expect((await queue.getJobs(['prioritized'])).map((job) => job.timestamp).sort()).toEqual(
      queuedAt,
    );
    expect(catchUpLines()).toEqual(['Text catch-up queued 2 versions']);
  });

  it('logs nothing on a run with nothing to queue', async () => {
    await startCatchUp();

    expect(catchUpLines()).toEqual([]);
  });

  it('starts without the queue server, and does its start-up run as soon as it is reached', async () => {
    const added = await addVersion();
    const gate = await startValkeyGate();
    try {
      workers.push(
        await startTestWorker({
          ...harness,
          logger,
          takesNoJobs: true,
          env: { REDIS_URL: gate.url },
        }),
      );
      expect(await queuedVersions()).toEqual([]);
      expect(logger.at('warn')).toContainEqual(
        expect.stringContaining('The text catch-up waits for the queue server'),
      );

      gate.open();

      await expect.poll(queuedVersions, { timeout: 10_000 }).toEqual([added.versionId]);
      expect(catchUpLines()).toEqual(['Text catch-up queued 1 version']);
      expect(logger.at('error')).not.toContainEqual(
        expect.stringContaining('The text catch-up failed'),
      );
    } finally {
      for (const worker of workers.splice(0)) await worker.close();
      await gate.stop();
    }
  });

  it('runs again every 15 minutes', async () => {
    const setInterval = vi.spyOn(globalThis, 'setInterval');
    await startCatchUp();
    const repeats = setInterval.mock.calls.filter(([, every]) => every === fifteenMinutes);
    expect(repeats.length).toBeGreaterThan(0);
    const added = await addVersion();

    for (const [run] of repeats) run();

    await expect.poll(queuedVersions).toEqual([added.versionId]);
    expect(catchUpLines()).toEqual(['Text catch-up queued 1 version']);
  });
});
