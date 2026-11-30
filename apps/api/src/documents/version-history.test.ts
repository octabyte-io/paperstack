import { createHash } from 'node:crypto';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { sample } from '../testing/samples.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('GET /api/v1/documents/{id}/versions', () => {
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

  /** Uploads one file as a new document and answers its id. */
  async function uploaded(name: string, bytes: Buffer = realPdf(1000)): Promise<string> {
    const response = await harness.upload([filePart(name, bytes)]);
    expect(response.status).toBe(201);
    return String(response.body.id);
  }

  /** Adds a version to a document, with a Change note when given. */
  async function added(id: string, name: string, bytes: Buffer, changeNote?: string) {
    const note = changeNote === undefined ? [] : [{ name: 'changeNote', body: changeNote }];
    const response = await harness.addVersion(id, [...note, filePart(name, bytes)]);
    expect(response.status).toBe(201);
  }

  /** Reads `path` under the document's history as the signed-in owner (or as `cookie` says). */
  async function history(id: string, query = '', cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}/versions${query}`, {
      headers: { cookie },
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  it('lists every version newest first, each with its own file name and Change note', async () => {
    const pdf = realPdf(1000);
    const png = await sample('png');
    const id = await uploaded('Lease.pdf', pdf);
    await added(id, 'scan_0042.png', png, 'Signed copy');
    const ann = { id: harness.owner.userId, name: 'Ann Lee', deactivated: false };

    const answer = await history(id);

    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({
      items: [
        {
          number: 2,
          fileName: 'scan_0042.png',
          mimeType: 'image/png',
          sizeBytes: png.length,
          sha256: sha256(png),
          changeNote: 'Signed copy',
          restoredFrom: null,
          createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) as unknown,
          createdBy: ann,
        },
        {
          number: 1,
          fileName: 'Lease.pdf',
          mimeType: 'application/pdf',
          sizeBytes: pdf.length,
          sha256: sha256(pdf),
          changeNote: '',
          restoredFrom: null,
          createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) as unknown,
          createdBy: ann,
        },
      ],
      nextCursor: null,
    });
  });

  it('pages with a cursor, 50 at a time unless asked', async () => {
    const id = await uploaded('Plan.pdf');
    for (let version = 2; version <= 5; version += 1) {
      await added(id, `v${String(version)}.pdf`, realPdf(100 + version));
    }
    const numbers = (body: Record<string, unknown>) =>
      (body.items as { number: number }[]).map(({ number }) => number);

    const all = await history(id);
    const first = await history(id, '?limit=2');
    const second = await history(id, `?limit=2&cursor=${String(first.body.nextCursor)}`);
    const last = await history(id, `?limit=2&cursor=${String(second.body.nextCursor)}`);

    expect(numbers(all.body)).toEqual([5, 4, 3, 2, 1]);
    expect(all.body.nextCursor).toBeNull();
    expect(numbers(first.body)).toEqual([5, 4]);
    expect(numbers(second.body)).toEqual([3, 2]);
    expect(numbers(last.body)).toEqual([1]);
    expect(last.body.nextCursor).toBeNull();
  });

  it('sends 50 versions when no limit is asked', async () => {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await harness.sql(
      `insert into document_versions (document_id, organization_id, version_number, file_name,
         storage_key, mime_type, size_bytes, sha256, created_by)
       select document_id, organization_id, n, file_name, storage_key || '-' || n, mime_type,
              size_bytes, sha256, created_by
       from document_versions, generate_series(2, 51) n`,
    );

    const answer = await history(String(id));

    expect((answer.body.items as unknown[]).length).toBe(50);
    expect(answer.body.nextCursor).toEqual(expect.any(String));
  });

  it.each(['0', '101', 'x'])('refuses the limit %j with 400 validation_failed', async (limit) => {
    const id = await uploaded('Plan.pdf');

    const answer = await history(id, `?limit=${limit}`);

    expect(answer.status).toBe(400);
    expect(answer.body.code).toBe('validation_failed');
  });

  it('refuses a cursor it never gave out with 400 validation_failed', async () => {
    const id = await uploaded('Plan.pdf');

    const answer = await history(id, '?cursor=bm9wZQ');

    expect(answer).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
  });

  it('lets a Viewer read it', async () => {
    const id = await uploaded('Plan.pdf');
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      email: `viewer-${String(Date.now())}@example.com`,
    });

    const answer = await history(id, '', await signIn(harness.url, viewer));

    expect(answer.status).toBe(200);
    expect((answer.body.items as unknown[]).length).toBe(1);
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
          const id = await uploaded('Old.pdf');
          await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-01-01');
          return id;
        },
      ],
    ])('%s', async (_, documentId) => {
      const answer = await history(await documentId());

      expect(answer).toMatchObject({ status: 404, body: { code: 'document_not_found' } });
    });
  });
});
