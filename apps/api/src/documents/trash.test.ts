import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addDocuments, addOtherOrganization } from '../testing/documents.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('moving a document to the trash and restoring it', () => {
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

  /** Calls the api as the signed-in owner (or as `cookie` says), answering status and body. */
  async function call(method: string, path: string, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1${path}`, { method, headers: { cookie } });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as unknown };
  }

  const moveToTrash = (id: string, cookie?: string) => call('DELETE', `/documents/${id}`, cookie);
  const restore = (id: string, cookie?: string) => call('POST', `/trash/${id}/restore`, cookie);
  const listedIds = async () => {
    const { body } = await call('GET', '/documents');
    return (body as { items: { id: string }[] }).items.map((item) => item.id);
  };

  const notFound = {
    type: 'about:blank',
    title: 'Not Found',
    status: 404,
    detail: 'This document does not exist or you cannot see it.',
    code: 'document_not_found',
  };

  it('answers 204, after which the list, the document and its download treat it as not found', async () => {
    const upload = await harness.upload([filePart('Lease.pdf', realPdf(100))]);
    const id = String(upload.body.id);

    expect(await moveToTrash(id)).toEqual({ status: 204, body: null });
    expect(await listedIds()).toEqual([]);
    expect(await call('GET', `/documents/${id}`)).toEqual({ status: 404, body: notFound });
    expect(await call('GET', `/documents/${id}/download`)).toEqual({
      status: 404,
      body: notFound,
    });
    expect(await harness.storedKeys()).toHaveLength(1);
  });

  it('answers an edit of a document in the trash with 404 and leaves its title alone', async () => {
    const upload = await harness.upload([filePart('Lease.pdf', realPdf(100))]);
    const id = String(upload.body.id);
    await moveToTrash(id);

    const edit = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Back from the trash' }),
    });

    expect({ status: edit.status, body: await edit.json() }).toEqual({
      status: 404,
      body: notFound,
    });
    await restore(id);
    expect(await call('GET', `/documents/${id}`)).toMatchObject({ body: { title: 'Lease' } });
  });

  it('answers 404 when the document is already in the trash', async () => {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await moveToTrash(id);

    expect(await moveToTrash(id)).toEqual({ status: 404, body: notFound });
  });

  it.each([
    ['an unknown id', '019a0000-0000-7000-8000-000000000000'],
    ['a malformed id', 'not-a-uuid'],
  ])('answers 404 for %s', async (_, id) => {
    expect(await moveToTrash(id)).toEqual({ status: 404, body: notFound });
  });

  it("answers 404 for another organization's document and leaves it in use", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs = ''] = await addDocuments(harness.databaseUrl, other, 1);

    expect(await moveToTrash(theirs)).toEqual({ status: 404, body: notFound });
    expect(await harness.sql(`select deleted_at from documents where id = $1`, [theirs])).toEqual([
      { deleted_at: null },
    ]);
  });

  it('lets a Member move any document in the organization to the trash', async () => {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    const member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Mo Member',
      email: `member-${id}@example.com`,
    });

    expect(await moveToTrash(id, await signIn(harness.url, member))).toEqual({
      status: 204,
      body: null,
    });
  });

  it('restores a document just as it was, in its old place in the list', async () => {
    const [newer = '', middle = '', older = ''] = await Promise.all([
      addDocuments(harness.databaseUrl, harness.owner, 1, '2026-03-03T10:00:00Z'),
      addDocuments(harness.databaseUrl, harness.owner, 1, '2026-03-02T10:00:00Z'),
      addDocuments(harness.databaseUrl, harness.owner, 1, '2026-03-01T10:00:00Z'),
    ]).then((ids) => ids.flat());
    const before = await call('GET', `/documents/${middle}`);
    await moveToTrash(middle);

    expect(await restore(middle)).toEqual({ status: 204, body: null });
    expect(await call('GET', `/documents/${middle}`)).toEqual(before);
    expect(await listedIds()).toEqual([newer, middle, older]);
  });

  it('leaves updated at and updated by alone when moving to the trash and restoring', async () => {
    const [id = ''] = await addDocuments(
      harness.databaseUrl,
      harness.owner,
      1,
      '2026-03-01T10:00:00Z',
    );
    const member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Mo Member',
      email: `member-${id}@example.com`,
    });
    const cookie = await signIn(harness.url, member);

    await moveToTrash(id, cookie);
    await restore(id, cookie);

    expect((await call('GET', `/documents/${id}`)).body).toMatchObject({
      updatedAt: '2026-03-01T10:00:00.000Z',
      updatedBy: { id: harness.owner.userId },
    });
  });

  it('records who moved the document to the trash and when, and clears both on restore', async () => {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await moveToTrash(id);
    const trashed = await harness.sql(
      `select deleted_by::text, deleted_at is not null as dated from documents where id = $1`,
      [id],
    );
    await restore(id);

    expect(trashed).toEqual([{ deleted_by: harness.owner.userId, dated: true }]);
    expect(
      await harness.sql(`select deleted_by, deleted_at from documents where id = $1`, [id]),
    ).toEqual([{ deleted_by: null, deleted_at: null }]);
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
        const [theirs] = await addDocuments(harness.databaseUrl, other, 1);
        await harness.sql(
          `update documents set deleted_at = now(), deleted_by = created_by where id = $1`,
          [theirs],
        );
        return theirs;
      },
    ],
  ])('answers 404 when restoring %s', async (_, idOf) => {
    expect(await restore(String(await idOf()))).toEqual({ status: 404, body: notFound });
  });

  it('answers 404 when restoring a document a second time', async () => {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await moveToTrash(id);
    await restore(id);

    expect(await restore(id)).toEqual({ status: 404, body: notFound });
  });

  it('records moving to the trash and restoring, each pointing at the document', async () => {
    const upload = await harness.upload([filePart('Lease.pdf', realPdf(100))]);
    const id = String(upload.body.id);

    await moveToTrash(id);
    await restore(id);

    const subject = { kind: 'document', id, name: 'Lease' };
    expect((await recordedEntries(harness.url, harness.cookie)).slice(0, 2)).toEqual([
      { activity: 'document.restored', subject, details: {} },
      { activity: 'document.trashed', subject, details: {} },
    ]);
  });

  it('records nothing for a refused move to the trash or restore', async () => {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await restore(id);
    await moveToTrash(id);
    await moveToTrash(id);

    expect(
      (await recordedEntries(harness.url, harness.cookie)).map(({ activity }) => activity),
    ).toEqual(['document.trashed']);
  });
});
