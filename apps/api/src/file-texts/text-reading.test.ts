import {
  largeTextFile,
  manyWordsText,
  permissionsOnlyPdf,
  quotedCsv,
  scannedPdf,
  textFile,
  textPdf,
  untidyPdf,
  untidyText,
  windowsText,
} from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { fileTextHas, openTextQueue, readFileText, runTextJob } from '../testing/file-texts.js';
import { expectPoppler } from '../testing/poppler.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startTestWorker } from '../testing/test-worker.js';
import { addStoredVersion } from '../testing/thumbnails.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import type { VersionQueue } from '../testing/version-queue.js';
import { WatchedStorage } from '../testing/watched-storage.js';
import type { TextReadLimits } from './text-read-limits.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

// Without Poppler this whole file fails, saying what to install; it is never skipped.
await expectPoppler();

describe('the worker reads the file text of TXT, CSV, Markdown and PDF files', () => {
  let harness: Harness;
  let storage: WatchedStorage;
  let worker: RunningWorker;
  let queue: VersionQueue;
  const logger = new RecordingLogger();
  const limits: TextReadLimits = {
    timeLimitMs: 60_000,
    outputCapBytes: 10 * 1024 * 1024,
    firstRetryMs: 50,
  };

  beforeAll(async () => {
    harness = await startUploadHarness();
    storage = new WatchedStorage(harness.storageFolder);
    worker = await startTestWorker({ ...harness, storage, textLimits: limits, logger });
    queue = openTextQueue(harness.queuePrefix);
  });

  beforeEach(async () => {
    await harness.reset();
    storage.unwatch();
    limits.outputCapBytes = 10 * 1024 * 1024;
    logger.entries.length = 0;
  });

  afterAll(async () => {
    await queue.close();
    await worker.close();
    await harness.stop();
  });

  /** Puts a file of stored type `mimeType` in place, runs its text job and answers its version id. */
  async function read(mimeType: string, file: Buffer): Promise<string> {
    const { versionId } = await addStoredVersion(harness, mimeType, file);
    await runTextJob(queue, versionId);
    return versionId;
  }

  /** Uploads one file as a new document and answers the id of its version. */
  async function uploaded(name: string, file: Buffer): Promise<string> {
    const response = await harness.upload([filePart(name, file)]);
    const [version] = await harness.sql(
      'select id::text from document_versions where document_id = $1',
      [response.body.id],
    );
    return String(version?.id);
  }

  /** Waits (up to about 15 seconds) until the worker has saved the version's file text. */
  async function savedText(versionId: string) {
    await expect
      .poll(() => readFileText(harness.databaseUrl, versionId), { timeout: 15_000 })
      .toBeDefined();
    return readFileText(harness.databaseUrl, versionId);
  }

  it.each([
    ['Notes.txt', 'txt', 'plumber'],
    ['Spending.csv', 'csv', 'bakery'],
    ['Meeting.md', 'md', 'budget'],
  ] as const)('keeps the words of an uploaded %s in its file text', async (name, kind, marker) => {
    const versionId = await uploaded(name, textFile(kind));

    const text = await savedText(versionId);

    expect(text?.failedAt).toBeNull();
    expect(text?.body.toLowerCase()).toContain(marker);
    expect(text?.indexesBody).toBe(true);
    expect(await fileTextHas(harness.databaseUrl, versionId, marker)).toBe(true);
  });

  it('reads a TXT in the old Windows encoding, so "Café" is found by cafe', async () => {
    const versionId = await read('text/plain', windowsText());

    expect((await readFileText(harness.databaseUrl, versionId))?.body).toContain('Café');
    expect(await fileTextHas(harness.databaseUrl, versionId, 'cafe')).toBe(true);
    expect(await fileTextHas(harness.databaseUrl, versionId, 'muller')).toBe(true);
  });

  it('reads a TXT holding a zero byte, dropping it like any control character', async () => {
    const versionId = await read('text/plain', Buffer.from('Plumber invoice\0 for the boiler'));

    const body = (await readFileText(harness.databaseUrl, versionId))?.body ?? '';
    expect(body).not.toContain('\0');
    expect(await fileTextHas(harness.databaseUrl, versionId, 'plumber')).toBe(true);
    expect(await fileTextHas(harness.databaseUrl, versionId, 'boiler')).toBe(true);
  });

  it('keeps a CSV as one row per line, header first, its cells joined by " · "', async () => {
    const versionId = await read('text/csv', quotedCsv());

    const body = (await readFileText(harness.databaseUrl, versionId))?.body ?? '';
    expect(body.split('\n').slice(0, 3)).toEqual([
      'Company · City',
      'Acme, Inc. · München',
      'Globex "East" · Springfield',
    ]);
    expect(body).not.toContain('Company: ');
  });

  it('tidies the text: joins hyphenated words, unties ligatures, drops control characters', async () => {
    const versionId = await read('text/plain', untidyText());

    const body = (await readFileText(harness.databaseUrl, versionId))?.body ?? '';
    for (const word of ['termination', 'file', 'invoice']) {
      expect(await fileTextHas(harness.databaseUrl, versionId, word)).toBe(true);
    }
    expect(body).not.toContain('  ');
    expect(body).not.toContain('\u0007');
  });

  it('reads only the first 4 MB of a TXT', async () => {
    const { versionId } = await addStoredVersion(
      harness,
      'text/plain',
      largeTextFile(20 * 1024 * 1024),
    );
    storage.unwatch();

    await runTextJob(queue, versionId);

    expect(storage.bytesRead).toBeGreaterThanOrEqual(4 * 1024 * 1024);
    expect(storage.bytesRead).toBeLessThan(5 * 1024 * 1024);
  });

  it('keeps at most the first 1,000,000 characters, exactly what its words index', async () => {
    const versionId = await read('text/plain', largeTextFile(3 * 1024 * 1024));

    const text = await readFileText(harness.databaseUrl, versionId);
    expect(text?.body).toHaveLength(1_000_000);
    expect(text?.cut).toBe(true);
    expect(text?.body.startsWith('Shopping list')).toBe(true);
    expect(text?.indexesBody).toBe(true);
    expect(logger.at('log')).toEqual([
      expect.stringMatching(/Cut the file text of version .*1,000,000/),
      'Job done',
    ]);
  });

  it('keeps the text read so far when the reader writes more than the output cap, and logs the cut', async () => {
    limits.outputCapBytes = 20;

    const versionId = await read('text/plain', textFile('txt'));

    const text = await readFileText(harness.databaseUrl, versionId);
    expect(text?.failedAt).toBeNull();
    expect(text?.body).toBe('Shopping list for th');
    expect(text?.cut).toBe(true);
    expect(logger.at('log')).toEqual([
      expect.stringContaining(`Cut the file text of version ${versionId}`),
      'Job done',
    ]);
  });

  it('halves a text with too many different words for one tsvector, and still saves it at once', async () => {
    const versionId = await read('text/plain', manyWordsText(110_000));

    const text = await readFileText(harness.databaseUrl, versionId);
    expect(text?.failedAt).toBeNull();
    expect(text?.indexesBody).toBe(true);
    expect(text?.body.length).toBeLessThan(990_000 / 2 + 10);
    expect(text?.cut).toBe(true);
    expect(await fileTextHas(harness.databaseUrl, versionId, 'aaaaaaab')).toBe(true);
    expect(logger.at('error')).toEqual([]);
    expect(logger.at('log')).toEqual([
      expect.stringContaining(`Cut the file text of version ${versionId}`),
      'Job done',
    ]);
  });

  it('keeps the text of every page of an uploaded PDF, page 2 too', async () => {
    const versionId = await uploaded('Report.pdf', textPdf());

    const text = await savedText(versionId);

    expect(text?.failedAt).toBeNull();
    expect(text?.cut).toBe(false);
    expect(text?.body).toContain('harbourmaster');
    expect(text?.indexesBody).toBe(true);
    expect(await fileTextHas(harness.databaseUrl, versionId, 'harbourmaster')).toBe(true);
    expect(await fileTextHas(harness.databaseUrl, versionId, 'quarterly')).toBe(true);
  });

  it('reads the whole of a PDF, not only its first 4 MB', async () => {
    const pdf = Buffer.concat([textPdf(), Buffer.alloc(6 * 1024 * 1024, '%')]);
    const { versionId } = await addStoredVersion(harness, 'application/pdf', pdf);
    storage.unwatch();

    await runTextJob(queue, versionId);

    expect(storage.bytesRead).toBe(pdf.length);
    expect(await fileTextHas(harness.databaseUrl, versionId, 'harbourmaster')).toBe(true);
  });

  it('keeps an empty text for a scanned PDF with no words: read, not failed', async () => {
    const versionId = await read('application/pdf', scannedPdf());

    expect(await readFileText(harness.databaseUrl, versionId)).toEqual({
      body: '',
      failedAt: null,
      cut: false,
      indexesBody: true,
    });
    expect(logger.at('error')).toEqual([]);
  });

  it('reads a permissions-only PDF, which opens without a password', async () => {
    const versionId = await read('application/pdf', permissionsOnlyPdf());

    expect(await fileTextHas(harness.databaseUrl, versionId, 'windmill')).toBe(true);
  });

  it('finds a PDF word split by a hyphen over two lines, and one written with a ligature, whole', async () => {
    const versionId = await read('application/pdf', untidyPdf());

    expect(await fileTextHas(harness.databaseUrl, versionId, 'termination')).toBe(true);
    expect(await fileTextHas(harness.databaseUrl, versionId, 'file')).toBe(true);
  });
});
