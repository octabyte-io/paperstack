import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyAuditLog, readAuditLog, recordedEntries } from '../testing/audit.js';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { putFileText } from '../testing/file-texts.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

describe('deleting for good and emptying the trash', () => {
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

  /** Calls the api as the signed-in owner, answering status and body. */
  async function call(method: string, path: string) {
    const response = await fetch(`${harness.url}/api/v1${path}`, {
      method,
      headers: { cookie: harness.cookie },
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as unknown };
  }

  const deleteForGood = (id: string) => call('DELETE', `/trash/${id}`);
  const emptyTrash = () => call('DELETE', '/trash');

  /** Uploads a file as the owner and moves it to the trash, answering its id. */
  async function uploadToTrash(fileName: string): Promise<string> {
    const upload = await harness.upload([filePart(fileName, realPdf(100))]);
    const id = String(upload.body.id);
    await call('DELETE', `/documents/${id}`);
    return id;
  }

  /**
   * Puts a thumbnail in place for every version of the document, as the worker would: a stored
   * file under `<version key>-thumbnail`, recorded on the version row. Answers the thumbnail keys.
   */
  async function addThumbnails(id: string): Promise<string[]> {
    const rows = await harness.sql(
      "update document_versions set thumbnail_key = storage_key || '-thumbnail' where document_id = $1 returning thumbnail_key",
      [id],
    );
    const keys = rows.map((row) => String(row.thumbnail_key));
    for (const key of keys) {
      const path = join(harness.storageFolder, key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, 'webp');
    }
    return keys;
  }

  const notFound = {
    type: 'about:blank',
    title: 'Not Found',
    status: 404,
    detail: 'This document does not exist or you cannot see it.',
    code: 'document_not_found',
  };

  /** The files waiting to be deleted, by key. */
  const waitingKeys = async () =>
    (await harness.sql('select key from files_to_delete order by key')).map((row) => row.key);

  const documentIds = async () =>
    (await harness.sql('select id::text from documents order by id')).map((row) => row.id);

  it('answers 204, removes the document and its versions, then the clean-up its stored file', async () => {
    const id = await uploadToTrash('Lease.pdf');
    expect(await harness.storedKeys()).toHaveLength(1);

    expect(await deleteForGood(id)).toEqual({ status: 204, body: null });
    expect(await documentIds()).toEqual([]);
    expect(await harness.sql('select id from document_versions')).toEqual([]);
    await expect.poll(() => harness.storedKeys()).toEqual([]);
    expect(await waitingKeys()).toEqual([]);
    expect(await call('GET', '/trash')).toEqual({
      status: 200,
      body: { items: [], nextCursor: null },
    });
  });

  it("removes the document's thumbnail from storage too", async () => {
    const id = await uploadToTrash('Lease.pdf');
    await addThumbnails(id);
    expect(await harness.storedKeys()).toHaveLength(2);

    expect(await deleteForGood(id)).toEqual({ status: 204, body: null });
    await expect.poll(() => harness.storedKeys()).toEqual([]);
  });

  it("removes the file text of the document's versions in the same step", async () => {
    const id = await uploadToTrash('Lease.pdf');
    const [version] = await harness.sql('select id::text from document_versions');
    await putFileText(harness.databaseUrl, String(version?.id), 'Termination clause');
    expect(await harness.sql('select version_id from document_version_texts')).toHaveLength(1);

    expect(await deleteForGood(id)).toEqual({ status: 204, body: null });
    expect(await harness.sql('select version_id from document_version_texts')).toEqual([]);
  });

  it('leaves the other documents and their files alone', async () => {
    const kept = await uploadToTrash('Kept.pdf');
    const keptKeys = await harness.storedKeys();
    const erased = await uploadToTrash('Erased.pdf');

    await deleteForGood(erased);

    expect(await documentIds()).toEqual([kept]);
    await expect.poll(() => harness.storedKeys()).toEqual(keptKeys);
  });

  it('answers 404 when deleting the same document for good a second time', async () => {
    const id = await uploadToTrash('Lease.pdf');
    await deleteForGood(id);

    expect(await deleteForGood(id)).toEqual({ status: 404, body: notFound });
  });

  it.each([
    [
      'a document in use',
      async () => (await addDocuments(harness.databaseUrl, harness.owner, 1))[0],
    ],
    ['an unknown id', () => Promise.resolve('019a0000-0000-7000-8000-000000000000')],
    ['a malformed id', () => Promise.resolve('not-a-uuid')],
    [
      "another organization's trashed document",
      async () => {
        const other = await addOtherOrganization(harness.databaseUrl);
        const [theirs = ''] = await addDocuments(harness.databaseUrl, other, 1);
        await putInTrash(harness.databaseUrl, [theirs], other, '2026-03-01T10:00:00Z');
        return theirs;
      },
    ],
  ])('answers 404 for %s and erases nothing', async (_, idOf) => {
    const id = String(await idOf());
    const before = await documentIds();

    expect(await deleteForGood(id)).toEqual({ status: 404, body: notFound });
    expect(await documentIds()).toEqual(before);
  });

  it('answers 404 for a document restored from the trash and keeps it', async () => {
    const id = await uploadToTrash('Lease.pdf');
    await call('POST', `/trash/${id}/restore`);

    expect(await deleteForGood(id)).toEqual({ status: 404, body: notFound });
    expect(await documentIds()).toEqual([id]);
    expect(await harness.storedKeys()).toHaveLength(1);
  });

  it('empties the trash, erasing only trashed documents and their files', async () => {
    const inUse = await harness.upload([filePart('In use.pdf', realPdf(100))]);
    const inUseKeys = await harness.storedKeys();
    await uploadToTrash('One.pdf');
    await uploadToTrash('Two.pdf');

    expect(await emptyTrash()).toEqual({ status: 204, body: null });
    expect(await documentIds()).toEqual([String(inUse.body.id)]);
    await expect.poll(() => harness.storedKeys()).toEqual(inUseKeys);
  });

  it('empties the trash with the thumbnails, fine with versions that have none', async () => {
    const withThumbnail = await uploadToTrash('One.pdf');
    await addThumbnails(withThumbnail);
    await uploadToTrash('Two.pdf');
    expect(await harness.storedKeys()).toHaveLength(3);

    expect(await emptyTrash()).toEqual({ status: 204, body: null });
    await expect.poll(() => harness.storedKeys()).toEqual([]);
  });

  it("leaves another organization's trash alone when emptying", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs = ''] = await addDocuments(harness.databaseUrl, other, 1);
    await putInTrash(harness.databaseUrl, [theirs], other, '2026-03-01T10:00:00Z');

    expect(await emptyTrash()).toEqual({ status: 204, body: null });
    expect(await documentIds()).toEqual([theirs]);
  });

  it('answers 204 when emptying an empty trash', async () => {
    expect(await emptyTrash()).toEqual({ status: 204, body: null });
  });

  it('records deleting a document for good, and nothing when it answers 404', async () => {
    const id = await uploadToTrash('Lease.pdf');
    await emptyAuditLog(harness.databaseUrl);

    await deleteForGood(id);
    await deleteForGood(id);

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([
      {
        activity: 'document.deleted_for_good',
        subject: { kind: 'document', id, name: 'Lease' },
        details: {},
      },
    ]);
  });

  it('records emptying a trash of 5 as one entry starting one per document, by one doer at one moment', async () => {
    const ids = await addDocuments(harness.databaseUrl, harness.owner, 5);
    await putInTrash(harness.databaseUrl, ids, harness.owner, '2026-03-01T10:00:00Z');

    await emptyTrash();

    // The entries it started fold under it, so the log lists the starter alone.
    const [emptied, ...folded] = await readAuditLog(harness.url, harness.cookie);
    expect(folded).toEqual([]);
    const started = await readAuditLog(
      harness.url,
      harness.cookie,
      `causedBy=${emptied?.id ?? ''}`,
    );
    expect(emptied).toMatchObject({
      activity: 'trash.emptied',
      subject: { kind: 'organization', id: harness.owner.organizationId, name: 'Acme Docs' },
      causedBy: null,
      startedCount: 5,
    });
    expect(started.map(({ subject }) => subject.id).sort()).toEqual([...ids].sort());
    expect(started.map(({ subject }) => subject.name).sort()).toEqual(
      [1, 2, 3, 4, 5].map((n) => `Document now #${String(n)}`),
    );
    for (const entry of started) {
      expect(entry).toMatchObject({
        activity: 'document.deleted_for_good',
        subject: { kind: 'document' },
        causedBy: emptied?.id,
        startedCount: 0,
        happenedAt: emptied?.happenedAt,
        doer: emptied?.doer,
      });
    }
    expect(emptied?.doer).toMatchObject({ kind: 'person', userId: harness.owner.userId });
  });

  it('records nothing when emptying an empty trash', async () => {
    await emptyTrash();

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([]);
  });
});
