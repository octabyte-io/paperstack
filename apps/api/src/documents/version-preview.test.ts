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
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { sample } from '../testing/samples.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

/** The most of a TXT a preview sends: 1 MB. */
const textLimit = 1_048_576;

describe('GET /api/v1/documents/{id}/versions/{number}/preview', () => {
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

  /**
   * A document uploaded as `name` (v1, `bytes`), then given a DOCX as its current version (v2) and
   * renamed "Signed contract.docx".
   */
  async function withOlderVersion(name: string, bytes: Buffer, contentType?: string) {
    const upload = await harness.upload([filePart(name, bytes, contentType)]);
    expect(upload.status).toBe(201);
    const id = String(upload.body.id);
    const added = await harness.addVersion(id, [filePart('Final.docx', await sample('docx'))]);
    expect(added.status).toBe(201);
    const renamed = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ fileName: 'Signed contract.docx' }),
    });
    expect(renamed.status).toBe(200);
    return id;
  }

  /** Previews version `number` as the signed-in owner (or as `cookie` says). */
  async function preview(id: string, number: string, cookie = harness.cookie) {
    const response = await fetch(
      `${harness.url}/api/v1/documents/${id}/versions/${number}/preview`,
      { headers: { cookie } },
    );
    return {
      status: response.status,
      headers: response.headers,
      body: Buffer.from(await response.arrayBuffer()),
    };
  }

  /** The status and problem code of a refused preview. */
  async function refusal(id: string, number: string, cookie?: string) {
    const answer = await preview(id, number, cookie);
    return { status: answer.status, code: (JSON.parse(answer.body.toString()) as Problem).code };
  }

  interface Problem {
    code: string;
  }

  it.each([
    ['Survey.pdf', 'application/pdf', '.pdf', () => Promise.resolve(twoPagePdf())],
    ['Photo.jpg', 'image/jpeg', '.jpg', () => solidJpg(40, 30, '#ff0000')],
    ['Plan.png', 'image/png', '.png', () => solidPng(40, 30, '#00ff00')],
    ['Sketch.webp', 'image/webp', '.webp', () => solidWebp(40, 30, '#0000ff')],
  ])(
    'sends an older %s byte for byte as %s, with the version download headers',
    async (name, type, extension, bytesOf) => {
      const bytes = await bytesOf();
      const id = await withOlderVersion(name, bytes, type);

      const answer = await preview(id, '1');

      expect(answer.status).toBe(200);
      expect(answer.body.equals(bytes)).toBe(true);
      expect(Object.fromEntries(answer.headers)).toMatchObject({
        'content-type': type,
        'content-length': String(bytes.length),
        'content-disposition': `attachment; filename="Signed contract${extension}"`,
        'x-content-type-options': 'nosniff',
        'content-security-policy': 'sandbox',
        'cross-origin-resource-policy': 'same-origin',
        'cache-control': 'private, no-store',
        'accept-ranges': 'none',
      });
    },
  );

  it('sends an older TXT byte for byte as UTF-8 text', async () => {
    const text = accentedText();
    const id = await withOlderVersion('Notes.txt', text, 'text/plain');

    const answer = await preview(id, '1');

    expect(answer.status).toBe(200);
    expect(answer.body.equals(text)).toBe(true);
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      'content-type': 'text/plain; charset=utf-8',
      'content-length': String(text.length),
      'content-disposition': 'attachment; filename="Signed contract.txt"',
      'content-security-policy': 'sandbox',
      'cache-control': 'private, no-store',
    });
  });

  it('cuts an older TXT over 1 MB on a character boundary', async () => {
    const file = Buffer.concat([largeTextFile(textLimit - 1), Buffer.from('€ and more\n', 'utf8')]);
    const id = await withOlderVersion('Log.txt', file, 'text/plain');

    const answer = await preview(id, '1');

    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(answer.headers.get('content-length')).toBe(String(textLimit - 1));
    expect(answer.body.equals(file.subarray(0, textLimit - 1))).toBe(true);
  });

  describe('judges each version by its own type', () => {
    it('previews a v1 PNG while the DOCX current version has no preview', async () => {
      const scan = await solidPng(20, 20, '#ff0000');
      const id = await withOlderVersion('Lease.png', scan, 'image/png');

      const older = await preview(id, '1');
      const current = await fetch(`${harness.url}/api/v1/documents/${id}/preview`, {
        headers: { cookie: harness.cookie },
      });

      expect(older.status).toBe(200);
      expect(older.body.equals(scan)).toBe(true);
      expect(current.status).toBe(409);
      expect(((await current.json()) as Problem).code).toBe('document_has_no_preview');
    });

    it('answers a v1 DOCX with 409 document_has_no_preview, without reading storage', async () => {
      const upload = await harness.upload([filePart('Report.docx', await sample('docx'))]);
      const id = String(upload.body.id);
      const added = await harness.addVersion(id, [filePart('Report.pdf', twoPagePdf())]);
      expect(added.status).toBe(201);
      for (const key of await harness.storedKeys()) await rm(join(harness.storageFolder, key));

      const answer = await preview(id, '1');

      expect(answer.status).toBe(409);
      expect(JSON.parse(answer.body.toString())).toEqual({
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'document_has_no_preview',
        detail: 'This type of file has no preview. Download it to open it.',
      });
    });
  });

  it('lets a Viewer preview an older version', async () => {
    const pdf = twoPagePdf();
    const id = await withOlderVersion('Lease.pdf', pdf);
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      email: `viewer-${String(Date.now())}@example.com`,
    });

    const answer = await preview(id, '1', await signIn(harness.url, viewer));

    expect(answer.status).toBe(200);
    expect(answer.body.equals(pdf)).toBe(true);
  });

  it('refuses a caller who is not signed in with 401 not_signed_in', async () => {
    const id = await withOlderVersion('Private.pdf', twoPagePdf());

    expect(await refusal(id, '1', '')).toEqual({ status: 401, code: 'not_signed_in' });
  });

  it.each(['99', '0', 'abc', '-1', '1.5', '01', '9999999999'])(
    'answers the version %j with 404 version_not_found',
    async (number) => {
      const id = await withOlderVersion('Lease.pdf', twoPagePdf());

      expect(await refusal(id, number)).toEqual({ status: 404, code: 'version_not_found' });
    },
  );

  describe('answers 404 document_not_found, whatever the number, for', () => {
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
          const id = await withOlderVersion('Trashed.pdf', twoPagePdf());
          await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-01-01');
          return id;
        },
      ],
    ])('%s', async (_, documentId) => {
      const id = await documentId();

      for (const number of ['1', '99', 'abc']) {
        expect(await refusal(id, number)).toEqual({ status: 404, code: 'document_not_found' });
      }
    });
  });

  it('answers 500 document_file_missing and logs the key when the stored file is gone', async () => {
    const id = await withOlderVersion('Gone.pdf', twoPagePdf());
    const [first] = await harness.sql(
      'select storage_key from document_versions where version_number = 1',
    );
    const key = String(first?.storage_key);
    await rm(join(harness.storageFolder, key));

    expect(await refusal(id, '1')).toEqual({ status: 500, code: 'document_file_missing' });
    expect(logger.at('error')).toContain(
      `The stored file of version 1 of document ${id} is missing (key ${key}).`,
    );
  });
});
