import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filePart,
  multipart,
  startUploadHarness,
  type UploadAnswer,
} from '../testing/upload-harness.js';
import { recordedEntries } from '../testing/audit.js';
import { RecordingLogger } from '../testing/recording-logger.js';

const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('POST /api/v1/documents', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({ logger });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('stores the file and answers 201 with where the document is and its list item', async () => {
    const bytes = realPdf(200_000);

    const response = await harness.upload([filePart('Site survey.pdf', bytes)]);

    expect(response.status).toBe(201);
    const id = String(response.body.id);
    expect(id).toMatch(uuid);
    expect(response.headers.get('location')).toBe(`/api/v1/documents/${id}`);
    const ann = { id: harness.owner.userId, name: 'Ann Lee', deactivated: false };
    const createdAt = String(response.body.createdAt);
    expect(createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(response.body).toEqual({
      id,
      title: 'Site survey',
      fileName: 'Site survey.pdf',
      description: '',
      mimeType: 'application/pdf',
      sizeBytes: 200_000,
      versionNumber: 1,
      versionId: expect.stringMatching(uuid) as unknown,
      thumbnailUrl: null,
      thumbnailPending: true,
      createdAt,
      createdBy: ann,
      updatedAt: createdAt,
      updatedBy: ann,
      tags: [],
      folder: null,
      values: [],
      level: 'manage',
      limited: false,
      pluginsCanSee: true,
      duplicateOf: [],
    });
  });

  it('keeps the bytes under <organization>/<document>/<version>, with size and SHA-256 from storage', async () => {
    const bytes = realPdf(150_000);

    const { body } = await harness.upload([filePart('scan.pdf', bytes)]);

    const [version] = await harness.sql(
      `select id::text, document_id::text, organization_id::text, version_number, storage_key,
              file_name, change_note, mime_type, size_bytes::int, sha256, created_by::text
       from document_versions`,
    );
    const key = `${harness.owner.organizationId}/${String(body.id)}/${String(version?.id)}`;
    expect(version).toMatchObject({
      document_id: body.id,
      organization_id: harness.owner.organizationId,
      version_number: 1,
      storage_key: key,
      file_name: 'scan.pdf',
      change_note: '',
      mime_type: 'application/pdf',
      size_bytes: 150_000,
      sha256: sha256(bytes),
      created_by: harness.owner.userId,
    });
    expect(await harness.storedKeys()).toEqual([key]);
    expect((await readFile(`${harness.storageFolder}/${key}`)).equals(bytes)).toBe(true);
  });

  describe('naming the document after the file', () => {
    it.each([
      ['a plain name', 'Site survey.pdf', 'Site survey.pdf'],
      ['a Windows path', 'C:\\Users\\ann\\a.pdf', 'a.pdf'],
      ['a path with dot-dot parts', '../../etc/passwd', 'passwd'],
      ['spaces around it', '  notes.txt  ', 'notes.txt'],
      ['control characters (a line feed sent as %0A, a tab)', 'Q3%0Are\tport.pdf', 'Q3report.pdf'],
      ['accents, decomposed (NFD)', 'Re\u0301sume\u0301.pdf', 'R\u00e9sum\u00e9.pdf'],
      ['non-Latin letters', '見積書 – Ελλάδα.pdf', '見積書 – Ελλάδα.pdf'],
      ['a name over 255 characters', `${'a'.repeat(300)}.pdf`, `${'a'.repeat(251)}.pdf`],
      ['a long non-Latin name', `${'東'.repeat(300)}.docx`, `${'東'.repeat(250)}.docx`],
    ])('keeps %s as the file name', async (_, filename, fileName) => {
      const response = await harness.upload([filePart(filename, realPdf(100))]);

      expect(response.status).toBe(201);
      expect(response.body.fileName).toBe(fileName);
      expect(await harness.sql('select file_name from documents')).toEqual([
        { file_name: fileName },
      ]);
    });

    it.each([
      ['the file name without its extension', 'scan_0042.pdf', 'scan_0042'],
      ['the whole file name when it has no extension', 'README', 'README'],
      ['all but the last extension', 'archive.tar.gz', 'archive.tar'],
      ['the whole file name when its only dot starts it', '.bashrc', '.bashrc'],
      ['no spaces before the extension', 'notes .txt', 'notes'],
    ])('titles the document %s', async (_, filename, title) => {
      const response = await harness.upload([filePart(filename, realPdf(100))]);

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({ title, fileName: filename });
    });

    it.each([
      ['only spaces', '   '],
      ['a dot', '.'],
      ['two dots', '..'],
      ['a path ending in a folder', 'reports/2026/'],
      ['only control characters', '%0A%0D'],
    ])('refuses a file name that is %s with 400 on file, storing nothing', async (_, filename) => {
      const response = await harness.upload([filePart(filename, realPdf(100))]);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        code: 'validation_failed',
        errors: [{ field: 'file', message: 'Must have a file name.' }],
      });
      expect(await harness.sql('select id from documents')).toEqual([]);
      expect(await harness.storedKeys()).toEqual([]);
    });

    it('lets two documents have the same file name and title', async () => {
      const first = await harness.upload([filePart('invoice.pdf', realPdf(100))]);
      const second = await harness.upload([filePart('invoice.pdf', realPdf(100))]);

      expect([first.status, second.status]).toEqual([201, 201]);
      expect(first.body.id).not.toBe(second.body.id);
      expect(await harness.sql('select title, file_name from documents')).toEqual([
        { title: 'invoice', file_name: 'invoice.pdf' },
        { title: 'invoice', file_name: 'invoice.pdf' },
      ]);
    });
  });

  it('keeps three uploads the same person sends at the same moment, each with its own bytes', async () => {
    const files = [realPdf(1000), realPdf(2000), realPdf(3000)];

    const answers = await Promise.all(
      files.map((bytes, at) => harness.upload([filePart(`page ${String(at + 1)}.pdf`, bytes)])),
    );

    expect(answers.map(({ status }) => status)).toEqual([201, 201, 201]);
    const ids = answers.map(({ body }) => String(body.id));
    expect(new Set(ids).size).toBe(3);
    const stored = await harness.sql(
      `select document_id::text, storage_key, sha256 from document_versions`,
    );
    for (const [at, id] of ids.entries()) {
      const version = stored.find((row) => row.document_id === id);
      const bytes = files[at] ?? Buffer.alloc(0);
      expect(version?.sha256).toBe(sha256(bytes));
      const kept = await readFile(`${harness.storageFolder}/${String(version?.storage_key)}`);
      expect(kept.equals(bytes)).toBe(true);
    }
  });

  describe('ignoring the type the client sent', () => {
    it.each([
      ['a matching one', 'application/pdf'],
      ['another one', 'image/png'],
      ['one the api has never heard of', 'application/x-paperstack-test'],
      ['a malformed one', 'not a type'],
      ['none', undefined],
    ])('stores a PDF as application/pdf when the client sent %s', async (_, sent) => {
      const response = await harness.upload([
        { name: 'file', filename: 'a', contentType: sent, body: realPdf(100) },
      ]);

      expect(response.status).toBe(201);
      expect(response.body.mimeType).toBe('application/pdf');
      expect(await harness.sql('select mime_type from document_versions')).toEqual([
        { mime_type: 'application/pdf' },
      ]);
    });
  });

  describe('refusing anything but one file part named file', () => {
    const onlyOneFile = 'Must be one file in a part named file, with nothing else.';

    async function expectRefused(response: UploadAnswer, message: string) {
      expect(response.status).toBe(400);
      expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json/);
      expect(response.body).toMatchObject({
        code: 'validation_failed',
        errors: [{ field: 'file', message }],
      });
      expect(await harness.sql('select id from documents')).toEqual([]);
      expect(await harness.storedKeys()).toEqual([]);
    }

    it('refuses a form with no file', async () => {
      await expectRefused(await harness.upload([]), 'Required.');
    });

    it('refuses a file in a part with another name', async () => {
      await expectRefused(
        await harness.upload([{ ...filePart('a.pdf', realPdf(100)), name: 'document' }]),
        onlyOneFile,
      );
    });

    it('refuses two files, keeping neither', async () => {
      const response = await harness.upload([
        filePart('a.pdf', realPdf(100)),
        filePart('b.pdf', realPdf(100)),
      ]);

      await expectRefused(response, onlyOneFile);
    });

    it.each([
      ['before', [{ name: 'note', body: 'hi' }, filePart('a.pdf', realPdf(100))]],
      ['after', [filePart('a.pdf', realPdf(100)), { name: 'note', body: 'hi' }]],
    ])('refuses an extra field %s the file, keeping nothing', async (_, parts) => {
      await expectRefused(await harness.upload(parts), onlyOneFile);
    });

    it('refuses a form cut off before its end', async () => {
      const { body, contentType } = multipart([filePart('a.pdf', realPdf(100))]);

      const response = await harness.post(body.subarray(0, body.length - 20), {
        'content-type': contentType,
      });

      await expectRefused(response, onlyOneFile);
    });

    it.each([
      ['JSON', 'application/json', '{"file":"a.pdf"}'],
      ['plain text', 'text/plain', 'hello'],
    ])('refuses a %s body', async (_, contentType, body) => {
      await expectRefused(
        await harness.post(body, { 'content-type': contentType }),
        'Must be sent as multipart/form-data.',
      );
    });

    it('answers 401 not_signed_in without a session', async () => {
      const { body, contentType } = multipart([filePart('a.pdf', realPdf(100))]);

      const response = await harness.post(body, { 'content-type': contentType, cookie: '' });

      expect(response.status).toBe(401);
      expect(response.body.code).toBe('not_signed_in');
      expect(await harness.storedKeys()).toEqual([]);
    });

    it('answers 403 csrf_rejected to an upload from another site', async () => {
      const { body, contentType } = multipart([filePart('a.pdf', realPdf(100))]);

      const response = await harness.post(body, {
        'content-type': contentType,
        'sec-fetch-site': 'cross-site',
      });

      expect(response.status).toBe(403);
      expect(response.body.code).toBe('csrf_rejected');
      expect(await harness.storedKeys()).toEqual([]);
    });
  });

  it('keeps nothing of an upload the client gives up on halfway', async () => {
    const { body, contentType } = multipart([filePart('big.pdf', realPdf(4_000_000))]);
    const request = httpRequest(`${harness.url}/api/v1/documents`, {
      method: 'POST',
      headers: {
        cookie: harness.cookie,
        'content-type': contentType,
        'content-length': String(body.length),
      },
    });
    request.on('error', () => undefined);
    request.write(body.subarray(0, body.length / 2));
    // Both waits poll for what the api does on its own time, which a busy machine slows down well
    // past Vitest's default one second, so each gets a generous deadline.
    await vi.waitFor(
      async () => {
        expect(await harness.tempFiles()).toHaveLength(1);
      },
      { timeout: 15_000 },
    );

    request.destroy();

    await vi.waitFor(
      async () => {
        expect(await harness.tempFiles()).toEqual([]);
      },
      { timeout: 15_000 },
    );
    expect(await harness.sql('select id from documents')).toEqual([]);
    expect(await harness.storedKeys()).toEqual([]);
    // A visitor closing the tab is no fault of the api's.
    expect(logger.at('error')).toEqual([]);
  });

  it('refuses an empty file with 400 on file, keeping nothing', async () => {
    const response = await harness.upload([filePart('empty.txt', '', 'text/plain')]);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'validation_failed',
      errors: [{ field: 'file', message: 'Must not be empty.' }],
    });
    expect(await harness.sql('select id from documents')).toEqual([]);
    expect(await harness.storedKeys()).toEqual([]);
    expect(await harness.tempFiles()).toEqual([]);
  });

  it('allows files up to 100 MB when UPLOAD_MAX_SIZE_MB is not set', async () => {
    const response = await fetch(`${harness.url}/api/v1/uploads/limits`, {
      headers: { cookie: harness.cookie },
    });

    expect(await response.json()).toMatchObject({ maxSizeBytes: 104_857_600 });
  });

  it('records the upload with the folder it landed in, null at the top', async () => {
    const [folder] = await harness.sql(
      `insert into folders (organization_id, name, created_by) values ($1, 'Invoices', $2)
       returning id::text`,
      [harness.owner.organizationId, harness.owner.userId],
    );

    const atTop = await harness.upload([filePart('Site survey.pdf', realPdf(1000))]);
    const inFolder = await harness.upload(
      [filePart('Invoice March.pdf', realPdf(1000))],
      `?folder=${String(folder?.id)}`,
    );

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([
      {
        activity: 'document.uploaded',
        subject: { kind: 'document', id: inFolder.body.id, name: 'Invoice March' },
        details: { folder: 'Invoices' },
      },
      {
        activity: 'document.uploaded',
        subject: { kind: 'document', id: atTop.body.id, name: 'Site survey' },
        details: { folder: null },
      },
    ]);
  });
});
