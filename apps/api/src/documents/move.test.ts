import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readEntriesWithEvents, recordedEntries } from '../testing/audit.js';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('moving a document with PATCH /api/v1/documents/{id}', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** Mo Diaz, a Member of the same organization. */
  let memberCookie: string;
  /** Vi Park, a Viewer of the same organization. */
  let viewerCookie: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const { organizationId } = harness.owner;
    memberCookie = await signIn(
      harness.url,
      await addPerson(harness.databaseUrl, organizationId, 'member'),
    );
    viewerCookie = await signIn(
      harness.url,
      await addPerson(harness.databaseUrl, organizationId, 'viewer', { email: 'vi@example.com' }),
    );
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Puts a folder straight into the database and answers its id. */
  async function addFolder(
    name: string,
    organization: { organizationId: string; userId: string } = harness.owner,
  ): Promise<string> {
    const [row] = await harness.sql(
      `insert into folders (organization_id, name, created_by) values ($1, $2, $3) returning id::text`,
      [organization.organizationId, name, organization.userId],
    );
    return String(row?.id);
  }

  /** One of the owner's documents, uploaded a while ago, sitting in `folderId` (or at the top). */
  async function addOne(folderId: string | null = null): Promise<string> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-02T03:04:05Z');
    await harness.sql(`update documents set folder_id = $1 where id = $2`, [folderId, id]);
    return String(id);
  }

  async function move(id: string, folderId: unknown, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ folderId }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Where the document sits and when and by whom it last changed, read straight from the database. */
  async function stored(id: string) {
    const [row] = await harness.sql(
      `select folder_id::text as "folderId", updated_at as "updatedAt", updated_by::text as "updatedBy"
       from documents where id = $1`,
      [id],
    );
    return row;
  }

  it('moves a document into a folder and answers it there', async () => {
    const invoices = await addFolder('Invoices');
    const id = await addOne();

    const answer = await move(id, invoices);

    expect(answer).toMatchObject({
      status: 200,
      body: { id, folder: { id: invoices, name: 'Invoices' } },
    });
    expect(await stored(id)).toMatchObject({ folderId: invoices });
  });

  it('moves a document out of all folders to the top with null', async () => {
    const invoices = await addFolder('Invoices');
    const id = await addOne(invoices);

    const answer = await move(id, null);

    expect(answer).toMatchObject({ status: 200, body: { id, folder: null } });
    expect(await stored(id)).toMatchObject({ folderId: null });
  });

  it('leaves updated at and updated by as they were', async () => {
    const invoices = await addFolder('Invoices');
    const id = await addOne();
    const before = await stored(id);

    const answer = await move(id, invoices, memberCookie);

    expect(answer.status).toBe(200);
    expect(answer.body.updatedAt).toBe('2026-01-02T03:04:05.000Z');
    expect(await stored(id)).toEqual({ ...before, folderId: invoices });
  });

  it('moves and edits a field in one call, moving updated at only for the field', async () => {
    const invoices = await addFolder('Invoices');
    const id = await addOne();

    const response = await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ folderId: invoices, title: 'Lease' }),
    });
    const body = (await response.json()) as Record<string, unknown>;

    expect(body).toMatchObject({ title: 'Lease', folder: { id: invoices } });
    expect(body.updatedAt).not.toBe('2026-01-02T03:04:05.000Z');
  });

  it.each([
    ['an unknown', () => Promise.resolve('0195b6c4-5a8e-7000-8000-000000000000')],
    ['a malformed', () => Promise.resolve('not-a-folder')],
    [
      'another organization’s',
      async () => addFolder('Theirs', await addOtherOrganization(harness.databaseUrl)),
    ],
  ])('refuses %s folder with 404 folder_not_found, changing nothing', async (_, folderOf) => {
    const invoices = await addFolder('Invoices');
    const id = await addOne(invoices);
    const before = await stored(id);

    const answer = await move(id, await folderOf());

    expect(answer).toMatchObject({ status: 404, body: { code: 'folder_not_found' } });
    expect(await stored(id)).toEqual(before);
  });

  it('refuses a trashed document with 404 document_not_found, changing nothing', async () => {
    const invoices = await addFolder('Invoices');
    const id = await addOne();
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-02-01T00:00:00Z');
    const before = await stored(id);

    const answer = await move(id, invoices);

    expect(answer).toMatchObject({ status: 404, body: { code: 'document_not_found' } });
    expect(await stored(id)).toEqual(before);
  });

  it.each([
    ['a trashed', true],
    ['an unknown', false],
  ])(
    'answers %s document with 404 document_not_found even for an unknown folder',
    async (_, trashed) => {
      const id = trashed ? await addOne() : '0195b6c4-5a8e-7000-8000-00000000d0c0';
      if (trashed) {
        await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-02-01T00:00:00Z');
      }

      const answer = await move(id, '0195b6c4-5a8e-7000-8000-000000000000');

      expect(answer).toMatchObject({ status: 404, body: { code: 'document_not_found' } });
    },
  );

  it('refuses a Viewer with 403, changing nothing', async () => {
    const invoices = await addFolder('Invoices');
    const id = await addOne();
    const before = await stored(id);

    const answer = await move(id, invoices, viewerCookie);

    expect(answer).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    expect(await stored(id)).toEqual(before);
  });

  it('records the move with the folder names, the top as null', async () => {
    const [old, invoices] = [await addFolder('Old'), await addFolder('Invoices')];
    const id = await addOne(old);
    const subject = { kind: 'document', id, name: 'Document 2026-01-02T03:04:05Z #1' };

    await move(id, invoices);
    await move(id, null);

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([
      { activity: 'document.moved', subject, details: { folder: { from: 'Invoices', to: null } } },
      {
        activity: 'document.moved',
        subject,
        details: { folder: { from: 'Old', to: 'Invoices' } },
      },
    ]);
  });

  it('records a move and a rename sent together as two entries', async () => {
    const invoices = await addFolder('Invoices');
    const id = await addOne();

    await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ folderId: invoices, title: 'Invoice March' }),
    });

    expect(
      (await recordedEntries(harness.url, harness.cookie)).map(({ activity, subject }) => [
        activity,
        subject.name,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['document.moved', 'Invoice March'],
        ['document.edited', 'Invoice March'],
      ]),
    );
  });

  it('sends document.moved carrying only the folder id as { from, to }, the top as null', async () => {
    const [old, invoices] = [await addFolder('Old'), await addFolder('Invoices')];
    const id = await addOne(old);

    await move(id, invoices);
    await move(id, null);

    const [toTop, toInvoices] = await readEntriesWithEvents(harness.url, harness.cookie);
    expect(toInvoices?.event).toEqual({
      kept: true,
      id: expect.any(String) as unknown,
      name: 'document.moved',
      version: 1,
      happenedAt: toInvoices?.happenedAt,
      organizationId: harness.owner.organizationId,
      doer: { kind: 'person', userId: harness.owner.userId, pluginName: null },
      subject: { kind: 'document', id },
      auditEntryId: toInvoices?.id,
      data: { changes: { folderId: { from: old, to: invoices } } },
      status: 'waiting',
      savedAt: toInvoices?.happenedAt,
      finishedAt: null,
      keptUntil: null,
      handlers: [],
    });
    expect(toTop?.event).toMatchObject({
      name: 'document.moved',
      data: { changes: { folderId: { from: invoices, to: null } } },
    });
  });

  it('a move and a rename sent together write two entries, each sending its one event', async () => {
    const invoices = await addFolder('Invoices');
    const id = await addOne();

    await fetch(`${harness.url}/api/v1/documents/${id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ folderId: invoices, title: 'Invoice March' }),
    });

    const entries = await readEntriesWithEvents(harness.url, harness.cookie);
    expect(entries.map(({ activity, event }) => ({ activity, event }))).toEqual(
      expect.arrayContaining([
        {
          activity: 'document.moved',
          event: expect.objectContaining({
            name: 'document.moved',
            data: { changes: { folderId: { from: null, to: invoices } } },
          }) as unknown,
        },
        {
          activity: 'document.edited',
          event: expect.objectContaining({
            name: 'document.updated',
            data: {
              changes: { title: { from: 'Document 2026-01-02T03:04:05Z #1', to: 'Invoice March' } },
            },
          }) as unknown,
        },
      ]),
    );
    expect(entries).toHaveLength(2);
    expect(await harness.sql('select name from events order by name')).toEqual([
      { name: 'document.moved' },
      { name: 'document.updated' },
    ]);
  });

  it('records nothing for a move to the folder it is already in', async () => {
    const invoices = await addFolder('Invoices');
    const [inFolder, atTop] = [await addOne(invoices), await addOne()];

    await move(inFolder, invoices);
    await move(atTop, null);

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([]);
    expect(await harness.sql('select id from events')).toEqual([]);
  });
});
