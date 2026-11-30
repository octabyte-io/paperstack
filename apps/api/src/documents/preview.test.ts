import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  accentedText,
  largeTextFile,
  solidJpg,
  solidPng,
  solidWebp,
  twoPagePdf,
} from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { sample } from '../testing/samples.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

/** The most of a TXT a preview sends: 1 MB. */
const textLimit = 1_048_576;

describe('GET /api/v1/documents/{id}/preview', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({ logger });
  });

  beforeEach(async () => {
    await harness.reset();
    logger.entries.length = 0;
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Uploads one file as the signed-in owner and answers the new document's id. */
  async function uploaded(name: string, bytes: Buffer, contentType?: string): Promise<string> {
    const upload = await harness.upload([filePart(name, bytes, contentType)]);
    expect(upload.status).toBe(201);
    return String(upload.body.id);
  }

  /** Previews a document as the signed-in owner (or as `cookie` says). */
  async function preview(id: string, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}/preview`, {
      headers: { cookie },
    });
    return {
      status: response.status,
      headers: response.headers,
      body: Buffer.from(await response.arrayBuffer()),
    };
  }

  /** The status and problem code of a refused preview. */
  async function refusal(id: string, cookie?: string) {
    const answer = await preview(id, cookie);
    return { status: answer.status, code: (JSON.parse(answer.body.toString()) as Problem).code };
  }

  interface Problem {
    code: string;
  }

  it.each([
    ['Survey.pdf', 'application/pdf', () => Promise.resolve(twoPagePdf())],
    ['Photo.jpg', 'image/jpeg', () => solidJpg(40, 30, '#ff0000')],
    ['Plan.png', 'image/png', () => solidPng(40, 30, '#00ff00')],
    ['Sketch.webp', 'image/webp', () => solidWebp(40, 30, '#0000ff')],
  ])('sends %s byte for byte as %s, with the download headers', async (name, type, bytesOf) => {
    const bytes = await bytesOf();
    const id = await uploaded(name, bytes, type);

    const answer = await preview(id);

    expect(answer.status).toBe(200);
    expect(answer.body.equals(bytes)).toBe(true);
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      'content-type': type,
      'content-length': String(bytes.length),
      'content-disposition': `attachment; filename="${name}"`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'private, no-store',
      'accept-ranges': 'none',
    });
  });

  it('sends a TXT byte for byte as UTF-8 text', async () => {
    const text = accentedText();
    const id = await uploaded('Notes.txt', text, 'text/plain');

    const answer = await preview(id);

    expect(answer.status).toBe(200);
    expect(answer.body.equals(text)).toBe(true);
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      'content-type': 'text/plain; charset=utf-8',
      'content-length': String(text.length),
      'content-disposition': 'attachment; filename="Notes.txt"',
      'content-security-policy': 'sandbox',
      'cache-control': 'private, no-store',
    });
  });

  describe('a TXT over 1 MB', () => {
    /** Previews a TXT of `before` bytes of filler, then `rest`, and answers what came back. */
    async function previewOf(before: number, rest: string) {
      const file = Buffer.concat([largeTextFile(before), Buffer.from(rest, 'utf8')]);
      expect(file.length).toBeGreaterThan(textLimit);
      const answer = await preview(await uploaded('Log.txt', file, 'text/plain'));
      expect(answer.status).toBe(200);
      expect(answer.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      expect(answer.headers.get('content-length')).toBe(String(answer.body.length));
      return { file, sent: answer.body };
    }

    it('is cut at exactly 1 MB when no character straddles it', async () => {
      const { file, sent } = await previewOf(textLimit - 4, 'abcd and more after the limit\n');

      expect(sent.equals(file.subarray(0, textLimit))).toBe(true);
    });

    it.each([
      ['a two-byte é', 1, 'é and more\n'],
      ['a three-byte €', 1, '€ and more\n'],
      ['a three-byte € two bytes in', 2, '€ and more\n'],
      ['a four-byte 📄', 1, '📄 and more\n'],
      ['a four-byte 📄 three bytes in', 3, '📄 and more\n'],
    ])('leaves out %s that straddles the limit whole', async (_, inside, rest) => {
      const { file, sent } = await previewOf(textLimit - inside, rest);

      expect(sent.length).toBe(textLimit - inside);
      expect(sent.equals(file.subarray(0, textLimit - inside))).toBe(true);
    });

    it('keeps a multi-byte character that ends right at the limit', async () => {
      const { file, sent } = await previewOf(textLimit - 2, 'é after it\n');

      expect(sent.equals(file.subarray(0, textLimit))).toBe(true);
      expect(sent.subarray(-2).toString('utf8')).toBe('é');
    });
  });

  it('answers a DOCX with 409 document_has_no_preview, without reading storage', async () => {
    const id = await uploaded('Report.docx', await sample('docx'));
    for (const key of await harness.storedKeys()) await rm(join(harness.storageFolder, key));

    const answer = await preview(id);

    expect(answer.status).toBe(409);
    expect(JSON.parse(answer.body.toString())).toEqual({
      type: 'about:blank',
      title: 'Conflict',
      status: 409,
      code: 'document_has_no_preview',
      detail: 'This type of file has no preview. Download it to open it.',
    });
  });

  it('previews the current version only, judged by its own type', async () => {
    const id = await uploaded('Lease.docx', await sample('docx'));
    const scan = await solidPng(20, 20, '#ff0000');
    const added = await harness.addVersion(id, [filePart('Lease.png', scan, 'image/png')]);
    expect(added.status).toBe(201);

    const answer = await preview(id);

    expect(answer.status).toBe(200);
    expect(answer.body.equals(scan)).toBe(true);
  });

  it('lets a Viewer preview', async () => {
    const pdf = twoPagePdf();
    const id = await uploaded('Lease.pdf', pdf);
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      email: `viewer-${String(Date.now())}@example.com`,
    });

    const answer = await preview(id, await signIn(harness.url, viewer));

    expect(answer.status).toBe(200);
    expect(answer.body.equals(pdf)).toBe(true);
  });

  it('refuses a caller who is not signed in with 401 not_signed_in', async () => {
    const id = await uploaded('Private.pdf', twoPagePdf());

    expect(await refusal(id, '')).toEqual({ status: 401, code: 'not_signed_in' });
  });

  describe('answers 404 document_not_found for', () => {
    it.each([
      ['an unknown id', () => Promise.resolve('01900000-0000-7000-8000-000000000000')],
      ['a malformed id', () => Promise.resolve('not-an-id')],
      [
        "another organization's document",
        async () => {
          const other = await addOtherOrganization(harness.databaseUrl);
          const [id] = await addDocuments(harness.databaseUrl, other, 1);
          return String(id);
        },
      ],
      [
        'a document in the trash',
        async () => {
          const id = await uploaded('Trashed.pdf', twoPagePdf());
          await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-01-01');
          return id;
        },
      ],
    ])('%s', async (_, documentId) => {
      expect(await refusal(await documentId())).toEqual({
        status: 404,
        code: 'document_not_found',
      });
    });
  });

  it('answers 500 document_file_missing and logs the id when the stored file is gone', async () => {
    const id = await uploaded('Gone.pdf', twoPagePdf());
    const [key = 'no-stored-key'] = await harness.storedKeys();
    await rm(join(harness.storageFolder, key));

    expect(await refusal(id)).toEqual({ status: 500, code: 'document_file_missing' });
    expect(logger.at('error').join('\n')).toContain(id);
  });

  it('records nothing for a preview', async () => {
    const id = await uploaded('Survey.pdf', twoPagePdf());

    const answer = await preview(id);

    expect(answer.status).toBe(200);
    expect(
      (await recordedEntries(harness.url, harness.cookie)).map(({ activity }) => activity),
    ).toEqual(['document.uploaded']);
  });
});
