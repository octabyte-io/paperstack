import { brokenWordDocFile, wordDocFile } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { fileTextHas, openTextQueue, readFileText } from '../testing/file-texts.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import type { VersionQueue } from '../testing/version-queue.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

describe('the worker reads the file text of old Word DOC files', () => {
  let harness: Harness;
  let worker: RunningWorker;
  let queue: VersionQueue;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness();
    worker = await startTestWorker({
      ...harness,
      textLimits: { timeLimitMs: 60_000, outputCapBytes: 10 * 1024 * 1024, firstRetryMs: 50 },
      logger,
    });
    queue = openTextQueue(harness.queuePrefix);
  });

  beforeEach(async () => {
    await harness.reset();
    logger.entries.length = 0;
  });

  afterAll(async () => {
    await queue.close();
    await worker.close();
    await harness.stop();
  });

  /**
   * Uploads the file as `name`, expects it stored as DOC by its first bytes, and waits (up to about
   * 15 seconds) until the worker has saved its file text. Answers its version id and that text.
   */
  async function uploadAndRead(name: string, file: Buffer) {
    const response = await harness.upload([filePart(name, file, 'application/octet-stream')]);
    expect(response.status).toBe(201);
    const [version] = await harness.sql(
      'select id::text, mime_type as "mimeType" from document_versions where document_id = $1',
      [response.body.id],
    );
    expect(version?.mimeType).toBe('application/msword');
    const versionId = String(version?.id);
    await expect
      .poll(() => readFileText(harness.databaseUrl, versionId), { timeout: 15_000 })
      .toBeDefined();
    return { versionId, text: await readFileText(harness.databaseUrl, versionId) };
  }

  it('reads the body and footnotes, leaving out comments', async () => {
    const { versionId, text } = await uploadAndRead('Letter.doc', wordDocFile());

    expect(text?.failedAt).toBeNull();
    expect(text?.indexesBody).toBe(true);
    for (const marker of ['lighthouse', 'Hollis', 'albatross']) {
      expect(text?.body).toContain(marker);
      expect(await fileTextHas(harness.databaseUrl, versionId, marker)).toBe(true);
    }
    expect(text?.body).not.toContain('walrus');
    expect(await fileTextHas(harness.databaseUrl, versionId, 'walrus')).toBe(false);
  });

  it('gives up for good on a broken DOC after one try', async () => {
    const { versionId, text } = await uploadAndRead('Broken.doc', brokenWordDocFile());

    expect(text?.failedAt).not.toBeNull();
    expect(text?.body).toBe('');
    expect(text?.indexesBody).toBeNull();
    expect((await queue.getJob(`text-${versionId}`))?.attemptsMade).toBe(1);
    await expect
      .poll(() => logger.at('error'))
      .toEqual([expect.stringContaining(`version ${versionId}`)]);
  });
});
