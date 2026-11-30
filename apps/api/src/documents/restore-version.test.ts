import { createHash } from 'node:crypto';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { sample } from '../testing/samples.js';
import { TestClock } from '../testing/test-clock.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

interface Version {
  number: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  changeNote: string;
  createdAt: string;
  createdBy: { id: string };
  restoredFrom: number | null;
}

describe('POST /api/v1/documents/{id}/versions/{number}/restore', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const clock = new TestClock();

  beforeAll(async () => {
    harness = await startUploadHarness({ clock });
  });

  beforeEach(async () => {
    await harness.reset();
    clock.set(new Date('2026-03-01T09:00:00.000Z'));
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

  /** Downloads `path` under the document as the signed-in owner. */
  async function downloaded(id: string, path = '/download'): Promise<Buffer> {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}${path}`, {
      headers: { cookie: harness.cookie },
    });
    expect(response.status).toBe(200);
    return Buffer.from(await response.arrayBuffer());
  }

  /** The document's whole history, newest first. */
  async function history(id: string): Promise<Version[]> {
    return ((await call('GET', `/documents/${id}/versions`)) as { items: Version[] }).items;
  }

  /**
   * "Signed lease.pdf": v1 a DOCX uploaded as "draft.docx", then v2 and v3 PDFs; the document is
   * now "Signed lease.pdf".
   */
  async function leaseAtV3() {
    const v1 = await sample('docx');
    const upload = await harness.upload([filePart('draft.docx', v1, 'application/octet-stream')]);
    expect(upload.status).toBe(201);
    const id = String(upload.body.id);
    await call('PATCH', `/documents/${id}`, { title: 'Lease' });
    const v2 = realPdf(2000);
    const v3 = realPdf(3000);
    for (const [name, bytes] of [
      ['Signed lease.pdf', v2],
      ['final.pdf', v3],
    ] as const) {
      const added = await harness.addVersion(id, [
        { name: 'changeNote', body: `Added ${name}` },
        filePart(name, bytes),
      ]);
      expect(added.status).toBe(201);
    }
    await harness.sql(`update documents set file_name = 'Signed lease.pdf' where id = $1`, [id]);
    return { id, v1, v2, v3 };
  }

  it('copies the version into a new one on top and answers 201 with the whole document', async () => {
    const { id, v1 } = await leaseAtV3();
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
    const historyBefore = await history(id);
    clock.set(new Date('2026-03-02T10:30:00.000Z'));

    const response = await harness.restoreVersion(id, 1);

    expect(response.status).toBe(201);
    expect(response.headers.get('location')).toBe(`/api/v1/documents/${id}`);
    expect(response.body).toEqual({
      ...before,
      fileName: 'Signed lease.docx',
      mimeType: historyBefore[2]?.mimeType,
      sizeBytes: v1.length,
      versionNumber: 4,
      versionId: expect.not.stringMatching(String(before.versionId)) as unknown,
      thumbnailUrl: null,
      thumbnailPending: expect.any(Boolean) as unknown,
      updatedAt: '2026-03-02T10:30:00.000Z',
      duplicateOf: [],
    });
    const fetched = (await call('GET', `/documents/${id}`)) as Record<string, unknown>;
    expect({ ...fetched, duplicateOf: [] }).toEqual(response.body);
  });

  it('adds a faithful copy marked with the number it came from, leaving the others alone', async () => {
    const { id, v1 } = await leaseAtV3();
    const historyBefore = await history(id);
    clock.set(new Date('2026-03-02T10:30:00.000Z'));

    await harness.restoreVersion(id, 1);

    const [v4, ...older] = await history(id);
    expect(older).toEqual(historyBefore);
    expect(older.map(({ restoredFrom }) => restoredFrom)).toEqual([null, null, null]);
    expect(v4).toEqual({
      number: 4,
      fileName: 'draft.docx',
      mimeType: historyBefore[2]?.mimeType,
      sizeBytes: v1.length,
      sha256: sha256(v1),
      changeNote: '',
      createdAt: '2026-03-02T10:30:00.000Z',
      createdBy: historyBefore[2]?.createdBy,
      restoredFrom: 1,
    });
  });

  it('keeps the copy under its own key, and both files download whole', async () => {
    const { id, v1 } = await leaseAtV3();
    const keysBefore = await harness.storedKeys();

    await harness.restoreVersion(id, 1);

    const keys = await harness.sql(
      'select storage_key from document_versions order by version_number',
    );
    const newKey = String(keys[3]?.storage_key);
    expect(newKey).toMatch(new RegExp(`^${harness.owner.organizationId}/${id}/[0-9a-f-]{36}$`));
    expect(keysBefore).not.toContain(newKey);
    expect(await harness.storedKeys()).toEqual([...keysBefore, newKey].sort());
    expect((await downloaded(id)).equals(v1)).toBe(true);
    expect((await downloaded(id, '/versions/1/download')).equals(v1)).toBe(true);
  });

  it('chains: restoring a restored version marks the new one with that number', async () => {
    const { id, v1 } = await leaseAtV3();
    await harness.restoreVersion(id, 1);
    await harness.addVersion(id, [filePart('later.pdf', realPdf(4000))]);

    const response = await harness.restoreVersion(id, 4);

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ versionNumber: 6, duplicateOf: [] });
    const [v6] = await history(id);
    expect(v6).toMatchObject({ number: 6, fileName: 'draft.docx', restoredFrom: 4 });
    expect((await downloaded(id)).equals(v1)).toBe(true);
  });

  it.each([0, 4, 5])(
    'has the database refuse a version restored from %i, not an older one',
    async (restoredFrom) => {
      const { id } = await leaseAtV3();
      await harness.restoreVersion(id, 1);

      await expect(
        harness.sql('update document_versions set restored_from = $1 where version_number = 4', [
          restoredFrom,
        ]),
      ).rejects.toThrow(/document_versions_restored_from_older/);
    },
  );

  it('never names duplicates, even when another document keeps the same bytes', async () => {
    const { id, v2 } = await leaseAtV3();
    expect((await harness.upload([filePart('Copy.pdf', v2)])).status).toBe(201);

    const response = await harness.restoreVersion(id, 2);

    expect(response.status).toBe(201);
    expect(response.body.duplicateOf).toEqual([]);
  });

  /** The stored versions of every document, and the stored files. */
  const stored = async () => ({
    versions: await harness.sql(
      'select document_id, version_number from document_versions order by 1, 2',
    ),
    keys: await harness.storedKeys(),
  });

  it('answers the newest version 409 version_is_current, adding nothing', async () => {
    const { id } = await leaseAtV3();
    const before = await stored();

    const response = await harness.restoreVersion(id, 3);

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('version_is_current');
    expect(await stored()).toEqual(before);
  });

  it.each(['4', '0', '-1', '01', '1.0', 'one', '9999999999'])(
    'answers the number %j 404 version_not_found, adding nothing',
    async (number) => {
      const { id } = await leaseAtV3();
      const before = await stored();

      const response = await harness.restoreVersion(id, number);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('version_not_found');
      expect(await stored()).toEqual(before);
    },
  );

  describe('answers 404 document_not_found, adding nothing, for', () => {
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
          const { id } = await leaseAtV3();
          await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-01-01');
          return id;
        },
      ],
    ])('%s', async (_, documentId) => {
      const id = await documentId();
      const before = await stored();

      const response = await harness.restoreVersion(id, 1);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe('document_not_found');
      expect(await stored()).toEqual(before);
    });
  });

  it("answers a Viewer's restore 403 not_allowed, leaving the history as it was", async () => {
    const { id } = await leaseAtV3();
    const historyBefore = await history(id);
    const before = await stored();
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      email: `viewer-${String(Date.now())}@example.com`,
    });

    const response = await harness.restoreVersion(id, 1, {
      cookie: await signIn(harness.url, viewer),
    });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('not_allowed');
    expect(await history(id)).toEqual(historyBefore);
    expect(await stored()).toEqual(before);
  });

  it('records the restore with the new number and the one it came from, on the document', async () => {
    const { id } = await leaseAtV3();

    await harness.restoreVersion(id, 1);
    const current = await harness.restoreVersion(id, 4);

    expect(current.status).toBe(409);
    expect((await recordedEntries(harness.url, harness.cookie)).slice(0, 2)).toEqual([
      {
        activity: 'version.restored',
        subject: { kind: 'document', id, name: 'Lease' },
        details: { version: 4, restoredFrom: 1 },
      },
      {
        activity: 'version.added',
        subject: { kind: 'document', id, name: 'Lease' },
        details: { version: 3 },
      },
    ]);
  });
});
