import { emailFile, htmlEmailFile, htmlFile } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import { fileTextHas, readFileText } from '../testing/file-texts.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

describe('the worker reads the file text of emails (EML) and web pages (HTML)', () => {
  let harness: Harness;
  let worker: RunningWorker;

  beforeAll(async () => {
    // EML and HTML can only be uploaded once an admin allows them.
    harness = await startUploadHarness({ env: { UPLOAD_ALLOWED_TYPES: 'eml,html' } });
    worker = await startTestWorker({
      ...harness,
      textLimits: { timeLimitMs: 60_000, outputCapBytes: 10 * 1024 * 1024, firstRetryMs: 50 },
    });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await worker.close();
    await harness.stop();
  });

  /**
   * Uploads the file as `name`, expects it stored as `mimeType` by its first bytes, and waits (up to
   * about 15 seconds) until the worker has saved its file text. Answers a check for whether a word
   * is in its indexed text, and that text.
   */
  async function uploadAndRead(name: string, file: Buffer, mimeType: string) {
    const response = await harness.upload([filePart(name, file, 'application/octet-stream')]);
    expect(response.status).toBe(201);
    const [version] = await harness.sql(
      'select id::text, mime_type as "mimeType" from document_versions where document_id = $1',
      [response.body.id],
    );
    expect(version?.mimeType).toBe(mimeType);
    const versionId = String(version?.id);
    await expect
      .poll(() => readFileText(harness.databaseUrl, versionId), { timeout: 15_000 })
      .toBeDefined();
    const text = await readFileText(harness.databaseUrl, versionId);
    expect(text?.failedAt).toBeNull();
    expect(text?.indexesBody).toBe(true);
    return {
      body: text?.body ?? '',
      has: (word: string) => fileTextHas(harness.databaseUrl, versionId, word),
    };
  }

  it("reads an email's subject, sender, recipients, date and body, and its attachments by name only", async () => {
    const { body, has } = await uploadAndRead('Mail.eml', emailFile(), 'message/rfc822');

    const markers = ['Grüße', 'pelican', 'Ottoline', 'Brackenbury', 'ottoline@example.com'];
    markers.push('Ferdinand', 'Quill', 'Marisol', 'Okonkwo', 'Oct', '2026', 'lighthouse');
    markers.push('inventory', 'harbour-ledger.txt');
    for (const marker of markers) expect(body).toContain(marker);
    for (const word of ['pelican', 'brackenbury', 'quill', 'okonkwo', 'oct', 'lighthouse']) {
      expect(await has(word)).toBe(true);
    }
    // Postgres keeps a file name as one word, which a search word matches by its start.
    expect(await has('harbour-ledger.txt')).toBe(true);
    expect(await has('harbour:*')).toBe(true);
    for (const word of ['zanzibar', 'tangerine']) {
      expect(body).not.toContain(word);
      expect(await has(word)).toBe(false);
    }
  });

  it("reads the visible text of an email's HTML part when it has no text part", async () => {
    const { body, has } = await uploadAndRead('Supper.eml', htmlEmailFile(), 'message/rfc822');

    expect(body).toContain('Supper plans');
    expect(body).toContain('cormorant café serves Fish & chips');
    expect(await has('cormorant')).toBe(true);
    expect(body).not.toContain('<b>');
    expect(body).not.toContain('periwinkle');
    expect(await has('periwinkle')).toBe(false);
  });

  it("reads a web page's visible text, not its scripts or styles", async () => {
    const { body, has } = await uploadAndRead('Page.html', htmlFile(), 'text/html');

    expect(body).toContain('Seen from the albatross');
    expect(body).toContain('meadowlark');
    expect(body).toContain('Acme Berlin');
    for (const word of ['albatross', 'meadowlark', 'acme', 'berlin']) {
      expect(await has(word)).toBe(true);
    }
    for (const word of ['scriptword', 'styleword', 'hrefword', '<h1>']) {
      expect(body).not.toContain(word);
    }
    for (const word of ['scriptword', 'styleword', 'hrefword']) {
      expect(await has(word)).toBe(false);
    }
  });
});
