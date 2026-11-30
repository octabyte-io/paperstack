import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuditEntryWithEvent } from '../audit/audit-entries.schemas.js';
import { eventCatalogue } from './event-shapes.js';
import { emptyAuditLog, readEntriesWithEvents, RecorderWithEvents } from '../testing/audit.js';
import { addDocuments } from '../testing/documents.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson } from '../testing/users.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;
type Person = Awaited<ReturnType<typeof addPerson>>;

/** Ali and Sara, Members of `harness`'s organization. */
async function twoMembers(harness: Harness): Promise<{ ali: Person; sara: Person }> {
  const member = (name: string, email: string) =>
    addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', { name, email });
  return {
    ali: await member('Ali Raza', 'ali@example.com'),
    sara: await member('Sara Khan', 'sara@example.com'),
  };
}

/** Makes a folder called `name` in `parentId` through the api; answers its id. */
async function addFolder(harness: Harness, name: string, parentId: string | null = null) {
  const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
    name,
    parentId,
  });
  return (JSON.parse(made.text) as { id: string }).id;
}

/** Puts a document called `title` into folder `folderId` straight into the database; answers its id. */
async function addDocumentIn(harness: Harness, folderId: string, title: string) {
  const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
  await harness.sql('update documents set folder_id = $2, title = $3 where id = $1', [
    id,
    folderId,
    title,
  ]);
  return id;
}

// Moving a folder, or changing who can use one, takes people off the limited documents inside
// that they can no longer see (see the ADR on knock-on changes sending one event per thing): each
// person taken off a document gets a started `document.person_removed` entry of their own, under
// the move or access change, sending `document.access_changed` with their user id and level.
describe('people taken off limited documents inside a folder', () => {
  let harness: Harness;
  let ali: Person;
  let sara: Person;
  let contracts: string;
  let board: string;
  let salary: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    ({ ali, sara } = await twoMembers(harness));
  });

  beforeEach(async () => {
    await harness.reset();
    contracts = await addFolder(harness, 'Contracts');
    board = await addFolder(harness, 'Board');
    await limitFolder(harness.url, harness.cookie, board, []);
    salary = await addDocumentIn(harness, contracts, 'Salary agreement');
    await limitDocument(harness.url, harness.cookie, salary, [
      { userId: ali.userId, level: 'edit' },
    ]);
    await emptyAuditLog(harness.databaseUrl);
  });

  afterAll(async () => {
    await harness.stop();
  });

  const call = (method: string, path: string, body?: unknown) =>
    callApi(harness.url, harness.cookie, method, path, body);

  /** The entries written since the log was last emptied that no other entry started. */
  const causes = () => readEntriesWithEvents(harness.url, harness.cookie);

  /** The entries `cause` started. */
  const startedBy = (cause: AuditEntryWithEvent) =>
    readEntriesWithEvents(harness.url, harness.cookie, `causedBy=${cause.id}`);

  /** Every event saved, by name. */
  const eventNames = async () =>
    (await harness.sql('select name from events order by name')).map(({ name }) => String(name));

  it('a move into a folder Ali cannot reach starts a person_removed for him on the document', async () => {
    const moved = await call('PATCH', `/api/v1/folders/${contracts}`, {
      parentId: board,
      trimAccess: true,
    });
    expect(moved.status).toBe(200);

    const [move, ...others] = await causes();
    expect(others).toEqual([]);
    expect(move).toMatchObject({
      activity: 'folder.moved',
      subject: { kind: 'folder', id: contracts },
      details: { folder: { from: null, to: 'Board' } },
      startedCount: 1,
      event: { name: 'folder.moved' },
    });
    expect(move?.details).not.toHaveProperty('trimmed');
    expect(await startedBy(move as AuditEntryWithEvent)).toMatchObject([
      {
        activity: 'document.person_removed',
        subject: { kind: 'document', id: salary, name: 'Salary agreement' },
        details: { person: 'Ali Raza', level: 'edit' },
        causedBy: move?.id,
        event: {
          name: 'document.access_changed',
          subject: { kind: 'document', id: salary },
          data: { change: 'person_removed', userId: ali.userId, level: { from: 'edit', to: null } },
        },
      },
    ]);
    expect(await eventNames()).toEqual(['document.access_changed', 'folder.moved']);
  });

  it('moving the document itself into a folder Ali cannot reach starts a person_removed for him', async () => {
    const moved = await call('PATCH', `/api/v1/documents/${salary}`, {
      folderId: board,
      trimAccess: true,
    });
    expect(moved.status).toBe(200);

    const [move, ...others] = await causes();
    expect(others).toEqual([]);
    expect(move).toMatchObject({
      activity: 'document.moved',
      subject: { kind: 'document', id: salary },
      details: { folder: { from: 'Contracts', to: 'Board' } },
      startedCount: 1,
      event: { name: 'document.moved' },
    });
    expect(move?.details).not.toHaveProperty('trimmed');
    expect(await startedBy(move as AuditEntryWithEvent)).toMatchObject([
      {
        activity: 'document.person_removed',
        subject: { kind: 'document', id: salary, name: 'Salary agreement' },
        details: { person: 'Ali Raza', level: 'edit' },
        causedBy: move?.id,
        event: {
          name: 'document.access_changed',
          subject: { kind: 'document', id: salary },
          data: { change: 'person_removed', userId: ali.userId, level: { from: 'edit', to: null } },
        },
      },
    ]);
    expect(await eventNames()).toEqual(['document.access_changed', 'document.moved']);
  });

  it('removing Ali from a folder over the document starts a person_removed for him on it', async () => {
    await limitFolder(harness.url, harness.cookie, contracts, [ali.userId]);
    // Limiting Contracts before naming Ali there took him off the document: name him again.
    const named = await call('PUT', `/api/v1/documents/${salary}/access/people/${ali.userId}`, {
      level: 'edit',
    });
    expect(named.status).toBe(200);
    await emptyAuditLog(harness.databaseUrl);

    const removed = await call(
      'DELETE',
      `/api/v1/folders/${contracts}/access/people/${ali.userId}`,
    );
    expect(removed.status).toBe(200);

    const [change, ...others] = await causes();
    expect(others).toEqual([]);
    expect(change).toMatchObject({
      activity: 'folder.person_removed',
      subject: { kind: 'folder', id: contracts },
      event: {
        name: 'folder.access_changed',
        data: { change: 'person_removed', userId: ali.userId, level: { from: 'delete', to: null } },
      },
    });
    expect(await startedBy(change as AuditEntryWithEvent)).toMatchObject([
      {
        activity: 'document.person_removed',
        subject: { kind: 'document', id: salary, name: 'Salary agreement' },
        details: { person: 'Ali Raza', level: 'edit' },
        causedBy: change?.id,
        event: {
          name: 'document.access_changed',
          data: { change: 'person_removed', userId: ali.userId, level: { from: 'edit', to: null } },
        },
      },
    ]);
  });

  it('limiting the folder starts a person_removed for everyone the document loses', async () => {
    const limited = await call('PUT', `/api/v1/folders/${contracts}/access/limited`, {
      limited: true,
    });
    expect(limited.status).toBe(200);

    const [change] = await causes();
    expect(change).toMatchObject({ activity: 'folder.limited', startedCount: 1 });
    expect(await startedBy(change as AuditEntryWithEvent)).toMatchObject([
      { activity: 'document.person_removed', event: { data: { userId: ali.userId } } },
    ]);
  });

  it('two people taken off two documents give four started entries and four events', async () => {
    const payroll = await addFolder(harness, 'Payroll');
    const lease = await addDocumentIn(harness, payroll, 'Lease');
    const deed = await addDocumentIn(harness, payroll, 'Deed');
    const both = [
      { userId: ali.userId, level: 'view' as const },
      { userId: sara.userId, level: 'upload' as const },
    ];
    await limitDocument(harness.url, harness.cookie, lease, both);
    await limitDocument(harness.url, harness.cookie, deed, both);
    await emptyAuditLog(harness.databaseUrl);

    const moved = await call('PATCH', `/api/v1/folders/${payroll}`, {
      parentId: board,
      trimAccess: true,
    });
    expect(moved.status).toBe(200);

    const [move] = await causes();
    const started = await startedBy(move as AuditEntryWithEvent);
    expect(started).toHaveLength(4);
    expect(
      started.map(({ subject, event }) => ({
        subject: subject.id,
        data: event && 'data' in event ? event.data : undefined,
      })),
    ).toEqual(
      expect.arrayContaining(
        [lease, deed].flatMap((document) => [
          {
            subject: document,
            data: {
              change: 'person_removed',
              userId: ali.userId,
              level: { from: 'view', to: null },
            },
          },
          {
            subject: document,
            data: {
              change: 'person_removed',
              userId: sara.userId,
              level: { from: 'upload', to: null },
            },
          },
        ]),
      ),
    );
    expect(await eventNames()).toEqual([
      ...Array<string>(4).fill('document.access_changed'),
      'folder.moved',
    ]);
  });

  it('a move that takes nobody off sends only folder.moved', async () => {
    const open = await addFolder(harness, 'Open');
    await emptyAuditLog(harness.databaseUrl);

    const moved = await call('PATCH', `/api/v1/folders/${contracts}`, { parentId: open });
    expect(moved.status).toBe(200);

    const [move] = await causes();
    expect(move).toMatchObject({ activity: 'folder.moved', startedCount: 0 });
    expect(await eventNames()).toEqual(['folder.moved']);
  });
});

// The started entries are written in the move's transaction: when one of their events can't be
// saved, nothing changes at all.
describe('a folder move whose started document.person_removed event cannot be saved', () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await startUploadHarness({
      recorder: new RecorderWithEvents(eventCatalogue, {
        'document.person_removed': 'document.renamed',
      }),
    });
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('answers 500 and changes nothing', async () => {
    const { ali } = await twoMembers(harness);
    const contracts = await addFolder(harness, 'Contracts');
    const board = await addFolder(harness, 'Board');
    await limitFolder(harness.url, harness.cookie, board, []);
    const salary = await addDocumentIn(harness, contracts, 'Salary agreement');
    await limitDocument(harness.url, harness.cookie, salary, [
      { userId: ali.userId, level: 'edit' },
    ]);
    await emptyAuditLog(harness.databaseUrl);

    const moved = await callApi(
      harness.url,
      harness.cookie,
      'PATCH',
      `/api/v1/folders/${contracts}`,
      {
        parentId: board,
        trimAccess: true,
      },
    );

    expect(moved.status).toBe(500);
    expect(await harness.sql('select parent_id from folders where id = $1', [contracts])).toEqual([
      { parent_id: null },
    ]);
    expect(
      await harness.sql('select level from document_people where document_id = $1', [salary]),
    ).toEqual([{ level: 'edit' }]);
    expect(await harness.sql('select id from audit_entries')).toEqual([]);
    expect(await harness.sql('select id from events')).toEqual([]);
  });
});
