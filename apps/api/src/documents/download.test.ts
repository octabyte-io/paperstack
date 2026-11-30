import { createHash } from 'node:crypto';
import { realPdf } from '@paperstack/config/test-files';
import contentDisposition from 'content-disposition';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addDocuments, addOtherOrganization } from '../testing/documents.js';
import { sample } from '../testing/samples.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

/** A real PDF of test file bytes with their known SHA-256. */
function testFile(sizeBytes: number) {
  const bytes = realPdf(sizeBytes);
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}

const sha256Of = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('GET /api/v1/documents/{id}/download', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Uploads one file as the signed-in owner and answers the new document's id. */
  async function uploaded(name: string, bytes: Buffer): Promise<string> {
    const upload = await harness.upload([filePart(name, bytes)]);
    expect(upload.status).toBe(201);
    return String(upload.body.id);
  }

  /** Downloads a document as the signed-in owner (or as `headers` say). */
  async function download(id: string, headers: Record<string, string> = {}) {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}/download`, {
      headers: { cookie: harness.cookie, ...headers },
    });
    return {
      status: response.status,
      headers: response.headers,
      body: Buffer.from(await response.arrayBuffer()),
    };
  }

  it('sends the current version byte for byte as a never-cached attachment', async () => {
    const file = testFile(256 * 1024 + 3);
    const id = await uploaded('Site survey.pdf', file.bytes);

    const answer = await download(id);

    expect(answer.status).toBe(200);
    expect(sha256Of(answer.body)).toBe(file.sha256);
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      'content-type': 'application/pdf',
      'content-length': String(file.bytes.length),
      'content-disposition': 'attachment; filename="Site survey.pdf"',
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      'cross-origin-resource-policy': 'same-origin',
      'cache-control': 'private, no-store',
      'accept-ranges': 'none',
    });
    expect(answer.headers.has('etag')).toBe(false);
    expect(answer.headers.has('content-encoding')).toBe(false);
  });

  it('sends the newest version when a document has several', async () => {
    const id = await uploaded('Report.pdf', testFile(100).bytes);
    const newer = await sample('png');
    const added = await harness.addVersion(id, [filePart('Second.png', newer, 'image/png')]);
    expect(added.status).toBe(201);

    const answer = await download(id);

    expect(answer.body.equals(newer)).toBe(true);
    expect(answer.headers.get('content-type')).toBe('image/png');
  });

  it.each(['not a type', 'text/', '../../etc', 'text/html\r\nx: y'])(
    'sends a stored type %j that is not a well-formed MIME type as application/octet-stream',
    async (stored) => {
      const id = await uploaded('Notes.txt', Buffer.from('Notes\n'));
      await harness.sql(`update document_versions set mime_type = $t$${stored}$t$`);

      const answer = await download(id);

      expect(answer.status).toBe(200);
      expect(answer.headers.get('content-type')).toBe('application/octet-stream');
    },
  );

  it('ignores a Range header and sends the whole file', async () => {
    const file = testFile(5000);
    const id = await uploaded('Scan.pdf', file.bytes);

    const answer = await download(id, { range: 'bytes=0-99' });

    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-length')).toBe('5000');
    expect(answer.headers.has('content-range')).toBe(false);
    expect(sha256Of(answer.body)).toBe(file.sha256);
  });

  describe('file names', () => {
    /** Downloads a file whose stored file name is `name` (written straight into the database). */
    async function dispositionFor(name: string): Promise<string> {
      const id = await uploaded('upload.pdf', testFile(10).bytes);
      await harness.sql(`update documents set file_name = $n$${name}$n$ where id = '${id}'`);
      return (await download(id)).headers.get('content-disposition') ?? '';
    }

    /** The name a client saves under: `filename*` when sent, else `filename`, which must be ASCII. */
    function savedName(disposition: string): string {
      const { type, parameters } = contentDisposition.parse(disposition);
      expect(type).toBe('attachment');
      expect(disposition).toMatch(/^attachment; filename="[\x20-\x7e]*"/);
      return parameters.filename ?? '';
    }

    it('sends accents, CJK and emoji as an ASCII filename plus a UTF-8 filename*', async () => {
      const disposition = await dispositionFor('Résumé – 東京 📄.pdf');

      expect(disposition).toBe(
        `attachment; filename="R?sum? ? ?? ?.pdf"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%E2%80%93%20%E6%9D%B1%E4%BA%AC%20%F0%9F%93%84.pdf`,
      );
    });

    it.each([
      'Résumé – 東京 📄.pdf',
      'He said "yes"; then, no.pdf',
      'two  spaces and %41 literal.pdf',
      "it's 100% done.txt",
    ])('round-trips %j', async (name) => {
      expect(savedName(await dispositionFor(name))).toBe(name);
    });

    it('keeps %41 as it is, never decoded', async () => {
      const disposition = await dispositionFor('%41.pdf');

      expect(savedName(disposition)).toBe('%41.pdf');
      expect(disposition).toContain(`filename*=UTF-8''%2541.pdf`);
    });

    it('drops folder parts, backslash ones too, and control characters', async () => {
      expect(savedName(await dispositionFor('reports/2026/q3.pdf'))).toBe('q3.pdf');
      expect(savedName(await dispositionFor('C:\\scans\\back\\slash.pdf'))).toBe('slash.pdf');
      expect(savedName(await dispositionFor('a\u0007b\u007f.pdf'))).toBe('ab.pdf');
    });

    it('sends a name shortened by upload as it was stored', async () => {
      const upload = await harness.upload([filePart(`${'a'.repeat(300)}.pdf`, realPdf(100))]);

      const answer = await download(String(upload.body.id));

      expect(savedName(answer.headers.get('content-disposition') ?? '')).toBe(
        `${'a'.repeat(251)}.pdf`,
      );
    });

    it.each(['folder/', '..', '\u0001\u0002', 'x/ . '])(
      'falls back to "document" when nothing usable is left of %j',
      async (name) => {
        expect(await dispositionFor(name)).toBe('attachment; filename="document"');
      },
    );
  });

  describe('refusals', () => {
    const notFound = {
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'This document does not exist or you cannot see it.',
      code: 'document_not_found',
    };

    /** The status and problem body for a download as the signed-in owner. */
    async function problemFor(id: string, headers: Record<string, string> = {}) {
      const answer = await download(id, headers);
      return {
        status: answer.status,
        contentType: answer.headers.get('content-type'),
        body: JSON.parse(answer.body.toString()) as unknown,
      };
    }

    it('refuses a caller who is not signed in with 401 not_signed_in', async () => {
      const id = await uploaded('Private.pdf', testFile(10).bytes);

      const answer = await problemFor(id, { cookie: '' });

      expect(answer).toMatchObject({ status: 401, body: { code: 'not_signed_in' } });
    });

    it('answers an unknown id with 404 document_not_found', async () => {
      const answer = await problemFor('019a0000-0000-7000-8000-000000000000');

      expect(answer).toEqual({
        status: 404,
        contentType: 'application/problem+json; charset=utf-8',
        body: notFound,
      });
    });

    it.each(['not-a-uuid', '123', '0'.repeat(32), "1' or '1'='1"])(
      'answers the malformed id %j with the same 404',
      async (id) => {
        expect(await problemFor(encodeURIComponent(id))).toMatchObject({
          status: 404,
          body: notFound,
        });
      },
    );

    it("answers another organization's document with the same 404", async () => {
      const [theirs] = await addDocuments(
        harness.databaseUrl,
        await addOtherOrganization(harness.databaseUrl),
        1,
      );

      expect(await problemFor(String(theirs))).toMatchObject({ status: 404, body: notFound });
    });

    it('answers a document in the trash with the same 404', async () => {
      const id = await uploaded('Trashed.pdf', testFile(10).bytes);
      await harness.sql(
        `update documents set deleted_at = now(), deleted_by = created_by where id = '${id}'`,
      );

      expect(await problemFor(id)).toMatchObject({ status: 404, body: notFound });
    });
  });

  it('records the download with the version number, on the document', async () => {
    const id = await uploaded('Site survey.pdf', testFile(1000).bytes);

    await download(id);

    expect((await recordedEntries(harness.url, harness.cookie))[0]).toEqual({
      activity: 'document.downloaded',
      subject: { kind: 'document', id, name: 'Site survey' },
      details: { version: 1 },
    });
  });
});
