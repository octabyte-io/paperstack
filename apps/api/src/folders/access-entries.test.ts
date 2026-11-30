import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyAuditLog, readAuditLog } from '../testing/audit.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson } from '../testing/users.js';

type Person = Awaited<ReturnType<typeof addPerson>>;

// "HR" is limited to Sara, Tom and Nadia; "HR/Payroll" is limited further to Nadia. "Board" sits
// at the top, open, holding "Minutes", limited to Sara and Ali. Each change to who has access
// writes its entry, and the people it takes off the lists inside are written as entries it started.
describe('folder access changes in the audit log', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let sara: Person;
  let tom: Person;
  let nadia: Person;
  let ali: Person;
  let hr: string;
  let payroll: string;
  let board: string;
  let minutes: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const member = (name: string, email: string) =>
      addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', { name, email });
    sara = await member('Sara Khan', 'sara@example.com');
    tom = await member('Tom Berg', 'tom@example.com');
    nadia = await member('Nadia Rahman', 'nadia@example.com');
    ali = await member('Ali Raza', 'ali@example.com');
  });

  beforeEach(async () => {
    await harness.reset();
    // Resetting keeps the users, so a test renaming one gives them their name back here.
    await harness.sql("update users set name = 'Ali Raza' where id = $1", [ali.userId]);
    await harness.sql("update users set name = 'Sara Khan' where id = $1", [sara.userId]);
    hr = await make('HR');
    payroll = await make('Payroll', hr);
    board = await make('Board');
    minutes = await make('Minutes', board);
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId, tom.userId, nadia.userId]);
    await limitFolder(harness.url, harness.cookie, payroll, [nadia.userId]);
    await limitFolder(harness.url, harness.cookie, minutes, [sara.userId, ali.userId]);
    await emptyAuditLog(harness.databaseUrl);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Makes a folder as the owner, which must succeed, and answers its id. */
  async function make(name: string, parentId: string | null = null) {
    const answer = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name,
      parentId,
    });
    expect(answer.status).toBe(201);
    return (JSON.parse(answer.text) as { id: string }).id;
  }

  const access = (id: string) => `/api/v1/folders/${id}/access`;
  const setLimited = (id: string, limited: boolean) =>
    callApi(harness.url, harness.cookie, 'PUT', `${access(id)}/limited`, { limited });
  const name = (id: string, userId: string, level = 'delete') =>
    callApi(harness.url, harness.cookie, 'PUT', `${access(id)}/people/${userId}`, { level });
  const unname = (id: string, userId: string) =>
    callApi(harness.url, harness.cookie, 'DELETE', `${access(id)}/people/${userId}`);

  const log = (query = '') => readAuditLog(harness.url, harness.cookie, query);
  const owner = () => ({ kind: 'person', userId: harness.owner.userId });

  it('records folder.opened and folder.limited with the doer and the folder, and nothing when it is so already', async () => {
    expect((await setLimited(hr, false)).status).toBe(200);
    expect((await setLimited(hr, false)).status).toBe(200);
    expect((await setLimited(hr, true)).status).toBe(200);
    expect((await setLimited(hr, true)).status).toBe(200);

    expect(await log()).toMatchObject([
      {
        activity: 'folder.limited',
        subject: { kind: 'folder', id: hr, name: 'HR' },
        details: {},
        doer: owner(),
        startedCount: 0,
      },
      {
        activity: 'folder.opened',
        subject: { kind: 'folder', id: hr, name: 'HR' },
        details: {},
        doer: owner(),
      },
    ]);
  });

  it('records folder.person_added naming the person, and nothing when they are on the list already', async () => {
    await harness.sql("update users set name = 'Ali Raza-Khan' where id = $1", [ali.userId]);

    expect((await name(board, ali.userId)).status).toBe(200);
    expect((await name(board, ali.userId)).status).toBe(200);

    expect(await log()).toMatchObject([
      {
        activity: 'folder.person_added',
        subject: { kind: 'folder', id: board, name: 'Board' },
        details: { person: 'Ali Raza-Khan', level: 'delete' },
        doer: owner(),
      },
    ]);
  });

  it('records folder.level_changed naming the person and the old and new level, and nothing for the same level again', async () => {
    await harness.sql("update users set name = 'Sara Khan-Berg' where id = $1", [sara.userId]);

    expect((await name(hr, sara.userId, 'view')).status).toBe(200);
    expect((await name(hr, sara.userId, 'view')).status).toBe(200);
    expect((await name(hr, sara.userId, 'manage')).status).toBe(200);

    expect(await log()).toMatchObject([
      {
        activity: 'folder.level_changed',
        subject: { kind: 'folder', id: hr, name: 'HR' },
        details: {
          person: 'Sara Khan-Berg',
          userId: sara.userId,
          level: { from: 'view', to: 'manage' },
        },
        doer: owner(),
      },
      {
        activity: 'folder.level_changed',
        subject: { kind: 'folder', id: hr, name: 'HR' },
        details: {
          person: 'Sara Khan-Berg',
          userId: sara.userId,
          level: { from: 'delete', to: 'view' },
        },
        doer: owner(),
        startedCount: 0,
      },
    ]);
  });

  it('records folder.person_removed naming the person, and nothing for someone not on the list', async () => {
    expect((await unname(hr, sara.userId)).status).toBe(200);
    expect((await unname(hr, sara.userId)).status).toBe(200);
    expect((await unname(hr, ali.userId)).status).toBe(200);

    expect(await log()).toMatchObject([
      {
        activity: 'folder.person_removed',
        subject: { kind: 'folder', id: hr, name: 'HR' },
        details: { person: 'Sara Khan' },
        doer: owner(),
        startedCount: 0,
      },
    ]);
  });

  it('records removing Nadia from HR, starting her removal from HR/Payroll', async () => {
    await unname(hr, nadia.userId);

    const [removed, ...rest] = await log();
    expect(rest).toEqual([]);
    expect(removed).toMatchObject({
      activity: 'folder.person_removed',
      subject: { kind: 'folder', id: hr, name: 'HR' },
      details: { person: 'Nadia Rahman' },
      startedCount: 1,
      causedBy: null,
    });
    expect(await log(`causedBy=${removed?.id ?? ''}`)).toMatchObject([
      {
        activity: 'folder.person_removed',
        subject: { kind: 'folder', id: payroll, name: 'Payroll' },
        details: { person: 'Nadia Rahman' },
        doer: owner(),
        causedBy: removed?.id,
        happenedAt: removed?.happenedAt,
      },
    ]);
  });

  it('records limiting a folder, starting the removals it trims from the lists inside', async () => {
    await setLimited(board, true);

    const [limited, ...rest] = await log();
    expect(rest).toEqual([]);
    expect(limited).toMatchObject({
      activity: 'folder.limited',
      subject: { kind: 'folder', id: board, name: 'Board' },
      startedCount: 2,
    });
    const started = await log(`causedBy=${limited?.id ?? ''}`);
    expect(
      started.map(({ activity, subject, details }) => [activity, subject.name, details]).sort(),
    ).toEqual([
      ['folder.person_removed', 'Minutes', { person: 'Ali Raza' }],
      ['folder.person_removed', 'Minutes', { person: 'Sara Khan' }],
    ]);
  });

  it('records a move that trims a limited folder’s list, starting the removals', async () => {
    const moved = await callApi(
      harness.url,
      harness.cookie,
      'PATCH',
      `/api/v1/folders/${minutes}`,
      {
        name: 'Board minutes',
        parentId: hr,
      },
    );
    expect(moved.status).toBe(200);

    const entries = await log();
    expect(entries.map(({ activity }) => activity).sort()).toEqual([
      'folder.moved',
      'folder.renamed',
    ]);
    const move = entries.find(({ activity }) => activity === 'folder.moved');
    expect(move).toMatchObject({
      details: { folder: { from: 'Board', to: 'HR' } },
      startedCount: 1,
    });
    expect(await log(`causedBy=${move?.id ?? ''}`)).toMatchObject([
      {
        activity: 'folder.person_removed',
        subject: { kind: 'folder', id: minutes, name: 'Board minutes' },
        details: { person: 'Ali Raza' },
        causedBy: move?.id,
      },
    ]);
  });

  it('records nothing for a refused change, and leaves written entries as they are', async () => {
    await unname(hr, tom.userId);
    const before = await log();

    expect((await name(payroll, ali.userId)).status).toBe(409);
    expect((await setLimited(payroll, false)).status).toBe(200);
    expect((await setLimited(payroll, true)).status).toBe(200);

    expect((await log()).slice(2)).toEqual(before);
  });
});
