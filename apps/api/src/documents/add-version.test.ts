import { createHash } from 'node:crypto';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addOtherOrganization, addDocuments, putInTrash } from '../testing/documents.js';
import { sample } from '../testing/samples.js';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('POST /api/v1/documents/{id}/versions', () => {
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

  /** Calls the api with a JSON body as the signed-in owner and answers the reply's body. */
  async function call(method: string, path: string, body?: unknown): Promise<unknown> {
    const response = await fetch(`${harness.url}/api/v1${path}`, {
      method,
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(response.ok).toBe(true);
    return response.json();
  }

  /** Uploads one file as a new document and answers it. */
  async function uploaded(name: string, bytes: Buffer = realPdf(1000)) {
    const response = await harness.upload([filePart(name, bytes)]);
    expect(response.status).toBe(201);
    return response.body;
  }

  /** Downloads a document's current version. */
  async function downloaded(id: string): Promise<Buffer> {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}/download`, {
      headers: { cookie: harness.cookie },
    });
    return Buffer.from(await response.arrayBuffer());
  }

  it('makes the file the current version and answers 201 with the whole document', async () => {
    const first = await uploaded('Signed lease.pdf');
    const id = String(first.id);
    const folder = (await call('POST', '/folders', { name: 'Leases', parentId: null })) as {
      id: string;
    };
    const tag = (await call('POST', '/tags', { name: 'Signed' })) as { id: string };
    const field = (await call('POST', '/fields', { name: 'Tenant', type: 'text' })) as {
      id: string;
    };
    await call('PATCH', `/documents/${id}`, { description: 'The lease', folderId: folder.id });
    await call('PUT', `/documents/${id}/tags/${tag.id}`);
    const before = (await call('PUT', `/documents/${id}/fields/${field.id}`, {
      value: 'Bo Chen',
    })) as Record<string, unknown>;
    const png = await sample('png');

    const response = await harness.addVersion(id, [filePart('scan_0042.png', png, 'image/png')]);

    expect(response.status).toBe(201);
    expect(response.headers.get('location')).toBe(`/api/v1/documents/${id}`);
    const updatedAt = String(response.body.updatedAt);
    expect(updatedAt > String(before.updatedAt)).toBe(true);
    expect(response.body).toEqual({
      ...before,
      fileName: 'Signed lease.png',
      mimeType: 'image/png',
      sizeBytes: png.length,
      versionNumber: 2,
      versionId: expect.not.stringMatching(String(before.versionId)) as unknown,
      updatedAt,
      duplicateOf: [],
    });
    const fetched = (await call('GET', `/documents/${id}`)) as object;
    expect({ ...fetched, duplicateOf: [] }).toEqual(response.body);
    expect((await downloaded(id)).equals(png)).toBe(true);
    const versions = await harness.sql(
      `select version_number, file_name, change_note, mime_type, size_bytes::int, sha256,
              storage_key, created_by::text, created_at = $1::timestamptz as at_update
       from document_versions order by version_number`,
      [updatedAt],
    );
    expect(versions[1]).toMatchObject({
      version_number: 2,
      file_name: 'scan_0042.png',
      change_note: '',
      mime_type: 'image/png',
      size_bytes: png.length,
      sha256: sha256(png),
      created_by: harness.owner.userId,
      at_update: true,
    });
    expect(String(versions[1]?.storage_key)).toMatch(
      new RegExp(`^${harness.owner.organizationId}/${id}/[0-9a-f-]{36}$`),
    );
    expect(await harness.storedKeys()).toHaveLength(2);
  });

  /** The stored versions of every document: number, file name and Change note. */
  const versions = () =>
    harness.sql('select version_number, file_name, change_note from document_versions order by 1');

  it.each([
    ['Signed lease.pdf', 'scan_0042.PDF', 'Signed lease.pdf'],
    ['Signed lease.pdf', 'scan', 'Signed lease'],
    ['README', 'notes.pdf', 'README.pdf'],
    ['Q3 report.final.pdf', 'b.pdf', 'Q3 report.final.pdf'],
  ])('renames %j to %j as %j, keeping the title', async (name, added, expected) => {
    const { id, title } = await uploaded(name);

    const response = await harness.addVersion(String(id), [filePart(added, realPdf(500))]);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ title, fileName: expected });
  });

  it('accepts a file identical to the current version', async () => {
    const bytes = realPdf(800);
    const { id } = await uploaded('Same.pdf', bytes);

    const response = await harness.addVersion(String(id), [filePart('Same.pdf', bytes)]);

    expect(response.status).toBe(201);
    expect(response.body.versionNumber).toBe(2);
  });

  it('refuses a type that is not allowed with 415, keeping nothing', async () => {
    const { id } = await uploaded('Plan.pdf');

    const response = await harness.addVersion(String(id), [
      filePart('plan.exe', Buffer.from('MZ\x90\x00not really a program'), 'application/pdf'),
    ]);

    expect(response.status).toBe(415);
    expect(await harness.storedKeys()).toHaveLength(1);
    expect(await versions()).toHaveLength(1);
  });

  describe('the Change note', () => {
    const noteOf = async (changeNote: string) => {
      const { id } = await uploaded('Plan.pdf');
      return harness.addVersion(String(id), [
        { name: 'changeNote', body: changeNote },
        filePart('plan.pdf', realPdf(300)),
      ]);
    };

    it.each([
      ['  Fixed the totals  ', 'Fixed the totals'],
      ['', ''],
      ['   ', ''],
      ['é'.repeat(255), 'é'.repeat(255)],
    ])('saves %j as %j', async (sent, saved) => {
      const response = await noteOf(sent);

      expect(response.status).toBe(201);
      expect((await versions())[1]).toMatchObject({ version_number: 2, change_note: saved });
    });

    it.each([
      ['é'.repeat(256), 'Must be at most 255 characters.'],
      ['First line\nSecond line', 'Must be one line of text.'],
    ])('refuses %j with 400, storing nothing', async (sent, message) => {
      const response = await noteOf(sent);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        code: 'validation_failed',
        errors: [{ field: 'changeNote', message }],
      });
      expect(await harness.storedKeys()).toHaveLength(1);
      expect(await versions()).toHaveLength(1);
    });

    it('saves none when no note is sent', async () => {
      const { id } = await uploaded('Plan.pdf');

      await harness.addVersion(String(id), [filePart('plan.pdf', realPdf(300))]);

      expect((await versions())[1]).toMatchObject({ change_note: '' });
    });

    it('refuses a note sent after the file with 400 and deletes the stored file', async () => {
      const { id } = await uploaded('Plan.pdf');

      const response = await harness.addVersion(String(id), [
        filePart('plan.pdf', realPdf(300)),
        { name: 'changeNote', body: 'Too late' },
      ]);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        code: 'validation_failed',
        errors: [{ field: 'changeNote', message: 'Must come before the file.' }],
      });
      expect(await harness.storedKeys()).toHaveLength(1);
      expect(await versions()).toHaveLength(1);
    });

    it('never reads a note from the query', async () => {
      const { id } = await uploaded('Plan.pdf');
      const { body, contentType } = multipart([filePart('plan.pdf', realPdf(300))]);

      const response = await harness.post(
        body,
        { 'content-type': contentType },
        `/${String(id)}/versions?changeNote=Hi`,
      );

      expect(response.status).toBe(201);
      expect((await versions())[1]).toMatchObject({ change_note: '' });
    });
  });

  it('answers 400 when no file is sent', async () => {
    const { id } = await uploaded('Plan.pdf');

    const response = await harness.addVersion(String(id), [{ name: 'changeNote', body: 'Hi' }]);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({
      code: 'validation_failed',
      errors: [{ field: 'file', message: 'Required.' }],
    });
  });

  describe('answers 404 document_not_found, storing nothing, for', () => {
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
          const { id } = await uploaded('Old.pdf');
          await putInTrash(harness.databaseUrl, [String(id)], harness.owner, '2026-01-01');
          return String(id);
        },
      ],
    ])('%s', async (_, documentId) => {
      const id = await documentId();
      const keysBefore = await harness.storedKeys();

      const response = await harness.addVersion(id, [filePart('a.pdf', realPdf(300))]);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('document_not_found');
      expect(await harness.storedKeys()).toEqual(keysBefore);
    });
  });

  it("answers a Viewer's version 403 not_allowed, storing nothing", async () => {
    const { id } = await uploaded('Plan.pdf');
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      email: `viewer-${String(Date.now())}@example.com`,
    });

    const response = await harness.addVersion(String(id), [filePart('a.pdf', realPdf(300))], {
      cookie: await signIn(harness.url, viewer),
    });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('not_allowed');
    expect(await harness.storedKeys()).toHaveLength(1);
  });

  it('numbers versions added at the same moment one after another, each with its bytes', async () => {
    const { id } = await uploaded('Plan.pdf');
    const files = [realPdf(20_000), realPdf(30_000)];

    const responses = await Promise.all(
      files.map((bytes) => harness.addVersion(String(id), [filePart('plan.pdf', bytes)])),
    );

    expect(responses.map(({ status }) => status)).toEqual([201, 201]);
    const rows = await harness.sql(
      'select version_number, sha256 from document_versions order by version_number',
    );
    expect(rows.map((row) => row.version_number)).toEqual([1, 2, 3]);
    expect(
      rows
        .slice(1)
        .map((row) => row.sha256)
        .sort(),
    ).toEqual(files.map(sha256).sort());
  });

  it('records the version added with its number, on the document', async () => {
    const id = String((await uploaded('Signed lease.pdf')).id);

    await harness.addVersion(id, [filePart('final.pdf', realPdf(2000))]);

    expect((await recordedEntries(harness.url, harness.cookie))[0]).toEqual({
      activity: 'version.added',
      subject: { kind: 'document', id, name: 'Signed lease' },
      details: { version: 2 },
    });
  });
});
