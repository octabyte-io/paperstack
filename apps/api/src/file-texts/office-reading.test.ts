import {
  openSheetFile,
  openSlidesFile,
  openTextFile,
  openTextFileWithManyEntries,
  sheetFile,
  sheetFileDeclaringHugeSize,
  slidesFile,
  wordFile,
  wordFileDeclaringHugeSize,
  wordFileWithManyEntries,
  wordFileWithRevisions,
} from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { fileTextHas, openTextQueue, readFileText } from '../testing/file-texts.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import type { VersionQueue } from '../testing/version-queue.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const pptx = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const odt = 'application/vnd.oasis.opendocument.text';
const ods = 'application/vnd.oasis.opendocument.spreadsheet';
const odp = 'application/vnd.oasis.opendocument.presentation';

describe('the worker reads the file text of Office and OpenDocument files', () => {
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
   * Uploads the file as `name`, expects it stored as `type` (DOCX unless named) by its first bytes,
   * and waits (up to about 15 seconds) until the worker has saved its file text. Answers its version
   * id and that text.
   */
  async function uploadAndRead(name: string, file: Buffer, type = docx) {
    const response = await harness.upload([filePart(name, file, 'application/octet-stream')]);
    expect(response.status).toBe(201);
    const [version] = await harness.sql(
      'select id::text, mime_type as "mimeType" from document_versions where document_id = $1',
      [response.body.id],
    );
    expect(version?.mimeType).toBe(type);
    const versionId = String(version?.id);
    await expect
      .poll(() => readFileText(harness.databaseUrl, versionId), { timeout: 15_000 })
      .toBeDefined();
    return { versionId, text: await readFileText(harness.databaseUrl, versionId) };
  }

  it('reads the body, headers, footers, footnotes and endnotes', async () => {
    const { versionId, text } = await uploadAndRead('Lease.docx', wordFile());

    expect(text?.failedAt).toBeNull();
    expect(text?.indexesBody).toBe(true);
    const markers = ['marigold', 'saffron', 'juniper', 'lighthouse', 'quartz', 'nightingale'];
    for (const marker of [...markers, 'obsidian']) {
      expect(text?.body).toContain(marker);
      expect(await fileTextHas(harness.databaseUrl, versionId, marker)).toBe(true);
    }
    expect(text?.body).toContain('Garden juniper');
  });

  it('leaves out comments, tracked changes, image descriptions and fallback copies', async () => {
    const { versionId, text } = await uploadAndRead('Harvest.docx', wordFileWithRevisions());

    expect(text?.body).toContain('orchard');
    expect(text?.body).toContain('harvest');
    for (const word of ['walrus', 'turnip', 'zeppelin', 'pelican', 'kestrel']) {
      expect(text?.body).not.toContain(word);
      expect(await fileTextHas(harness.databaseUrl, versionId, word)).toBe(false);
    }
  });

  // Named with no extension, so only the file's first bytes can tell its type.
  it.each([
    [
      'an Excel file (XLSX)',
      sheetFile(),
      xlsx,
      ['tamarind', '4815162342', '45292', 'pomegranate', 'cinnabar'],
    ],
    ['a PowerPoint file (PPTX)', slidesFile(), pptx, ['heron', 'lantern', 'marmalade']],
    ['an OpenDocument text (ODT)', openTextFile(), odt, ['letter', 'bergamot']],
    ['an OpenDocument spreadsheet (ODS)', openSheetFile(), ods, ['cardamom', '271828']],
    ['an OpenDocument presentation (ODP)', openSlidesFile(), odp, ['galleon', 'pistachio']],
  ])(
    'reads %s, leaving out comments, formulas and image descriptions',
    async (_, file, type, markers) => {
      const { versionId, text } = await uploadAndRead('Upload', file, type);

      expect(text?.failedAt).toBeNull();
      expect(text?.indexesBody).toBe(true);
      for (const marker of markers) {
        expect(text?.body.toLowerCase()).toContain(marker);
        expect(await fileTextHas(harness.databaseUrl, versionId, marker)).toBe(true);
      }
      for (const word of ['walrus', 'albatross', 'pelican', 'turnip']) {
        expect(text?.body).not.toContain(word);
        expect(await fileTextHas(harness.databaseUrl, versionId, word)).toBe(false);
      }
    },
  );

  it.each([
    ['declaring a huge size', wordFileDeclaringHugeSize(), docx, /size/],
    ['with too many entries', wordFileWithManyEntries(10_001), docx, /entries/],
    ['in an XLSX declaring a huge size', sheetFileDeclaringHugeSize(), xlsx, /size/],
    ['in an ODT with too many entries', openTextFileWithManyEntries(10_001), odt, /entries/],
  ])('gives up for good on a zip bomb %s after one try', async (_, file, type, reason) => {
    const { versionId, text } = await uploadAndRead('Bomb', file, type);

    expect(text?.failedAt).not.toBeNull();
    expect(text?.body).toBe('');
    expect(text?.indexesBody).toBeNull();
    expect((await queue.getJob(`text-${versionId}`))?.attemptsMade).toBe(1);
    await expect
      .poll(() => logger.at('error'))
      .toEqual([expect.stringContaining(`version ${versionId}`)]);
    expect(logger.at('error')[0]).toMatch(reason);
  });
});
