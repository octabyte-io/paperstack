import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readAuditLog, readEntry } from '../testing/audit.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson } from '../testing/users.js';

// Sara (the Owner, Ann Lee here) mirrors her folder tree from events: making "Invoices", renaming
// it, moving it under "Finance" and deleting it each send one folder event naming only ids and what
// changed. What sits inside a moved folder sends nothing; a deleted folder's folders send their own
// `folder.deleted` and its documents their own `document.trashed` next to the folder's.
describe('folders send created, updated, moved and deleted events', () => {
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

  async function makeFolder(name: string, parentId: string | null = null): Promise<string> {
    const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name,
      parentId,
    });
    expect(made.status).toBe(201);
    return (JSON.parse(made.text) as { id: string }).id;
  }

  async function change(id: string, body: Record<string, unknown>): Promise<void> {
    const answer = await callApi(
      harness.url,
      harness.cookie,
      'PATCH',
      `/api/v1/folders/${id}`,
      body,
    );
    expect(answer.status).toBe(200);
  }

  async function upload(folderId: string): Promise<string> {
    const answer = await harness.upload(
      [filePart('Invoice March.pdf', realPdf(1024))],
      `?folder=${folderId}`,
    );
    expect(answer.status).toBe(201);
    return String(answer.body.id);
  }

  /** The newest entry of `activity`, as the single entry answer gives it. */
  async function newest(activity: string) {
    const entries = await readAuditLog(harness.url, harness.cookie, `activity=${activity}`);
    return readEntry(harness.url, harness.cookie, entries[0]?.id ?? '');
  }

  /** Each event saved, as its id, name and subject id. */
  const savedEvents = async () =>
    (await harness.sql('select id, name, subject_id from events')) as {
      id: string;
      name: string;
      subject_id: string;
    }[];

  /** The events saved while `act` ran, as their names and subject ids, sorted. */
  async function eventsDuring(act: () => Promise<void>) {
    const before = new Set((await savedEvents()).map(({ id }) => id));
    await act();
    return (await savedEvents())
      .filter(({ id }) => !before.has(id))
      .map(({ name, subject_id }) => ({ name, subjectId: subject_id }))
      .sort((a, b) => `${a.name} ${a.subjectId}`.localeCompare(`${b.name} ${b.subjectId}`));
  }

  it('making "Invoices" at the top sends folder.created with an empty parentId', async () => {
    const id = await makeFolder('Invoices');

    const entry = await newest('folder.created');
    expect(entry.event).toMatchObject({
      kept: true,
      name: 'folder.created',
      version: 1,
      happenedAt: entry.happenedAt,
      organizationId: harness.owner.organizationId,
      doer: { kind: 'person', userId: harness.owner.userId },
      subject: { kind: 'folder', id },
      auditEntryId: entry.id,
      data: { parentId: null },
    });
  });

  it('making a folder inside another names its parent', async () => {
    const finance = await makeFolder('Finance');
    await makeFolder('Invoices', finance);

    expect((await newest('folder.created')).event).toMatchObject({
      name: 'folder.created',
      data: { parentId: finance },
    });
  });

  it('moving "Invoices" under "Finance" sends folder.moved from the top to Finance', async () => {
    const finance = await makeFolder('Finance');
    const id = await makeFolder('Invoices');

    await change(id, { parentId: finance });

    const entry = await newest('folder.moved');
    expect(entry.event).toMatchObject({
      name: 'folder.moved',
      version: 1,
      subject: { kind: 'folder', id },
      auditEntryId: entry.id,
      data: { changes: { parentId: { from: null, to: finance } } },
    });
  });

  it('renaming sends folder.updated with only the name change', async () => {
    const id = await makeFolder('Invoices');

    await change(id, { name: 'Bills' });

    const entry = await newest('folder.renamed');
    expect(entry.event).toMatchObject({
      name: 'folder.updated',
      version: 1,
      subject: { kind: 'folder', id },
      auditEntryId: entry.id,
    });
    expect((entry.event as { data: unknown }).data).toEqual({
      changes: { name: { from: 'Invoices', to: 'Bills' } },
    });
  });

  it('a rename and a move together send one folder.updated and one folder.moved', async () => {
    const finance = await makeFolder('Finance');
    const id = await makeFolder('Invoices');

    expect(await eventsDuring(() => change(id, { name: 'Bills', parentId: finance }))).toEqual([
      { name: 'folder.moved', subjectId: id },
      { name: 'folder.updated', subjectId: id },
    ]);
  });

  it('a save that changes nothing sends nothing', async () => {
    const id = await makeFolder('Invoices');

    expect(await eventsDuring(() => change(id, { name: 'Invoices', parentId: null }))).toEqual([]);
  });

  it('moving a folder sends one folder.moved and nothing for what is inside', async () => {
    const finance = await makeFolder('Finance');
    const id = await makeFolder('Invoices');
    await upload(id);
    const march = await makeFolder('March', id);
    await upload(march);

    expect(await eventsDuring(() => change(id, { parentId: finance }))).toEqual([
      { name: 'folder.moved', subjectId: id },
    ]);
  });

  it('deleting a folder sends folder.deleted and one document.trashed per document', async () => {
    const finance = await makeFolder('Finance');
    const id = await makeFolder('Invoices', finance);
    const documents = [await upload(id), await upload(id)].sort();

    expect(
      await eventsDuring(async () => {
        const answer = await callApi(
          harness.url,
          harness.cookie,
          'DELETE',
          `/api/v1/folders/${id}`,
        );
        expect(answer.status).toBe(204);
      }),
    ).toEqual([
      ...documents.map((subjectId) => ({ name: 'document.trashed', subjectId })),
      { name: 'folder.deleted', subjectId: id },
    ]);
    const entry = await newest('folder.deleted');
    expect(entry.event).toMatchObject({
      name: 'folder.deleted',
      version: 1,
      subject: { kind: 'folder', id },
      auditEntryId: entry.id,
      data: { parentId: finance },
    });
  });

  /** Deletes folder `id` as the Owner, expecting it done. */
  async function remove(id: string): Promise<void> {
    const answer = await callApi(harness.url, harness.cookie, 'DELETE', `/api/v1/folders/${id}`);
    expect(answer.status).toBe(204);
  }

  it('deleting "Finance" holding "Invoices" holding "2026" sends folder.deleted for each, led back to Finance', async () => {
    const finance = await makeFolder('Finance');
    const invoices = await makeFolder('Invoices', finance);
    const year = await makeFolder('2026', invoices);

    expect(await eventsDuring(() => remove(finance))).toEqual(
      [finance, invoices, year]
        .map((subjectId) => ({ name: 'folder.deleted', subjectId }))
        .sort((a, b) => a.subjectId.localeCompare(b.subjectId)),
    );
    const starter = await newest('folder.deleted');
    expect(starter.event).toMatchObject({
      subject: { kind: 'folder', id: finance },
      auditEntryId: starter.id,
      data: { parentId: null },
    });
    const started = await Promise.all(
      (await readAuditLog(harness.url, harness.cookie, `causedBy=${starter.id}`)).map(({ id }) =>
        readEntry(harness.url, harness.cookie, id),
      ),
    );
    const byName = started.sort((x, y) => x.subject.name.localeCompare(y.subject.name));
    expect(byName).toMatchObject([
      {
        activity: 'folder.deleted',
        subject: { kind: 'folder', id: year, name: '2026' },
        details: { folder: 'Invoices' },
        causedBy: starter.id,
        event: {
          name: 'folder.deleted',
          auditEntryId: byName[0]?.id,
          data: { parentId: invoices },
        },
      },
      {
        activity: 'folder.deleted',
        subject: { kind: 'folder', id: invoices, name: 'Invoices' },
        details: { folder: 'Finance' },
        causedBy: starter.id,
        event: { name: 'folder.deleted', auditEntryId: byName[1]?.id, data: { parentId: finance } },
      },
    ]);
  });

  it('a document already in the Trash inside sends nothing; one in use sends document.trashed', async () => {
    const finance = await makeFolder('Finance');
    const invoices = await makeFolder('Invoices', finance);
    const inUse = await upload(invoices);
    const binned = await upload(invoices);
    const trashing = await callApi(
      harness.url,
      harness.cookie,
      'DELETE',
      `/api/v1/documents/${binned}`,
    );
    expect(trashing.status).toBe(204);

    expect(await eventsDuring(() => remove(finance))).toEqual(
      [
        { name: 'document.trashed', subjectId: inUse },
        { name: 'folder.deleted', subjectId: finance },
        { name: 'folder.deleted', subjectId: invoices },
      ].sort((a, b) => `${a.name} ${a.subjectId}`.localeCompare(`${b.name} ${b.subjectId}`)),
    );
  });

  it('a deleted folder’s access list goes with it and sends no access event', async () => {
    const finance = await makeFolder('Finance');
    const invoices = await makeFolder('Invoices', finance);
    const sara = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      email: 'sara@example.com',
    });
    await limitFolder(harness.url, harness.cookie, invoices, [sara.userId]);

    const names = (await eventsDuring(() => remove(finance))).map(({ name }) => name);

    expect(names).toEqual(['folder.deleted', 'folder.deleted']);
    expect(await harness.sql('select folder_id from folder_people')).toEqual([]);
  });
});
