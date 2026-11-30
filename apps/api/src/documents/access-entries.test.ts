import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyAuditLog, readAuditLog } from '../testing/audit.js';
import {
  addContractsPeople,
  buildContractsWorld,
  type ContractsPeople,
  type ContractsWorld,
  documentAccessCalls,
} from '../testing/contracts-world.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// "Contracts" is open and names Sara (Manage access), Omar (Can edit) and Lena (Can view); Ali is
// named nowhere, so he gets the Default level, Can delete. "Salary agreement" sits in Contracts,
// following it. Each change to who has access to it writes one entry pointing at the document,
// naming who it was about; a change that changes nothing, and a refusal, write nothing.
describe('document access changes in the audit log', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: ContractsPeople;
  let world: ContractsWorld;
  let calls: ReturnType<typeof documentAccessCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    people = await addContractsPeople(harness);
    calls = documentAccessCalls(harness);
  });

  beforeEach(async () => {
    world = await buildContractsWorld(harness, people);
    await emptyAuditLog(harness.databaseUrl);
  });

  afterAll(async () => {
    await harness.stop();
  });

  const log = () => readAuditLog(harness.url, harness.cookie);
  const owner = () => ({ kind: 'person', userId: harness.owner.userId });
  const salary = () => ({ kind: 'document', id: world.salary, name: 'Salary agreement' });
  /** Limits Salary agreement to Sara (Manage access) and Lena (Can view), then empties the log. */
  async function limitSalary() {
    await limitDocument(harness.url, harness.cookie, world.salary, [
      { userId: people.sara.userId, level: 'manage' },
      { userId: people.lena.userId, level: 'view' },
    ]);
    await emptyAuditLog(harness.databaseUrl);
  }

  it('records document.access_limited naming the starting people and levels, and nothing when it is limited already', async () => {
    const limit = {
      limited: true,
      people: [
        { userId: people.sara.userId, level: 'manage' },
        { userId: people.lena.userId, level: 'view' },
      ],
    };
    expect((await calls.setLimited(world.salary, limit)).status).toBe(200);
    expect((await calls.setLimited(world.salary, limit)).status).toBe(200);

    expect(await log()).toMatchObject([
      {
        activity: 'document.access_limited',
        doer: owner(),
        subject: salary(),
        details: {
          people: [
            { person: 'Lena Weber', level: 'view' },
            { person: 'Sara Khan', level: 'manage' },
          ],
        },
      },
    ]);
  });

  it('records document.access_followed naming who was on the list, and nothing when it follows already', async () => {
    await limitSalary();

    expect((await calls.setLimited(world.salary, { limited: false })).status).toBe(200);
    expect((await calls.setLimited(world.salary, { limited: false })).status).toBe(200);

    expect(await log()).toMatchObject([
      {
        activity: 'document.access_followed',
        doer: owner(),
        subject: salary(),
        details: {
          people: [
            { person: 'Lena Weber', level: 'view' },
            { person: 'Sara Khan', level: 'manage' },
          ],
        },
      },
    ]);
  });

  it('records document.person_added with the level, document.level_changed with the old and new level, and nothing for the same level again', async () => {
    await limitSalary();

    expect((await calls.name(world.salary, people.omar.userId, 'view')).status).toBe(200);
    expect((await calls.name(world.salary, people.omar.userId, 'edit')).status).toBe(200);
    expect((await calls.name(world.salary, people.omar.userId, 'edit')).status).toBe(200);

    expect(await log()).toMatchObject([
      {
        activity: 'document.level_changed',
        doer: owner(),
        subject: salary(),
        details: {
          person: 'Omar Haddad',
          userId: people.omar.userId,
          level: { from: 'view', to: 'edit' },
        },
      },
      {
        activity: 'document.person_added',
        subject: salary(),
        details: { person: 'Omar Haddad', level: 'view' },
      },
    ]);
  });

  it('records document.person_removed with the old level, and nothing for someone not on it', async () => {
    await limitSalary();

    expect((await calls.unname(world.salary, people.lena.userId)).status).toBe(200);
    expect((await calls.unname(world.salary, people.lena.userId)).status).toBe(200);

    expect(await log()).toMatchObject([
      {
        activity: 'document.person_removed',
        doer: owner(),
        subject: salary(),
        details: { person: 'Lena Weber', level: 'view' },
      },
    ]);
  });

  it('writes nothing for a refused change', async () => {
    await limitSalary();

    expect((await calls.name(world.salary, people.vic.userId, 'manage')).status).toBe(422);
    expect((await calls.name(world.salary, people.ada.userId, 'view')).status).toBe(409);
    expect((await calls.unname(world.salary, people.lena.userId, people.omar.cookie)).status).toBe(
      404,
    );
    expect((await calls.setLimited(world.salary, { limited: true, people: 'x' })).status).toBe(400);

    expect(await log()).toEqual([]);
  });

  describe('a move that trims a limited document', () => {
    let archive: string;

    beforeEach(async () => {
      const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
        name: 'Archive',
        parentId: null,
      });
      archive = (JSON.parse(made.text) as { id: string }).id;
      await limitFolder(harness.url, harness.cookie, archive, [people.sara.userId]);
      await limitDocument(harness.url, harness.cookie, world.salary, [
        { userId: people.sara.userId, level: 'manage' },
        { userId: people.omar.userId, level: 'edit' },
        { userId: people.lena.userId, level: 'view' },
      ]);
      await emptyAuditLog(harness.databaseUrl);
    });

    it('starts a document.person_removed for each person a document move trims off it', async () => {
      const moved = await callApi(
        harness.url,
        harness.cookie,
        'PATCH',
        `/api/v1/documents/${world.salary}`,
        { folderId: archive, trimAccess: true },
      );
      expect(moved.status).toBe(200);

      const [entry, ...others] = await log();
      expect(others).toEqual([]);
      expect(entry).toMatchObject({
        activity: 'document.moved',
        subject: salary(),
        startedCount: 2,
      });
      expect(entry?.details).toEqual({ folder: { from: 'Contracts', to: 'Archive' } });
      const started = (
        await readAuditLog(harness.url, harness.cookie, `causedBy=${entry?.id ?? ''}`)
      ).map(({ activity, subject, details }) => [activity, subject, details]);
      expect(started).toEqual(
        expect.arrayContaining([
          ['document.person_removed', salary(), { person: 'Lena Weber', level: 'view' }],
          ['document.person_removed', salary(), { person: 'Omar Haddad', level: 'edit' }],
        ]),
      );
      expect(started).toHaveLength(2);
    });

    it('names no one in the document.moved entry of a move that trims nobody', async () => {
      const moved = await callApi(
        harness.url,
        harness.cookie,
        'PATCH',
        `/api/v1/documents/${world.salary}`,
        { folderId: null },
      );
      expect(moved.status).toBe(200);

      const [entry] = await log();
      expect(entry?.details).toEqual({ folder: { from: 'Contracts', to: null } });
    });

    it('starts a document.person_removed for each person a folder move trims off a document', async () => {
      const moved = await callApi(
        harness.url,
        harness.cookie,
        'PATCH',
        `/api/v1/folders/${world.contracts}`,
        { parentId: archive, trimAccess: true },
      );
      expect(moved.status).toBe(200);

      const [entry, ...others] = await log();
      expect(others).toEqual([]);
      expect(entry).toMatchObject({
        activity: 'folder.moved',
        subject: { kind: 'folder', id: world.contracts, name: 'Contracts' },
      });
      expect(entry?.details).toEqual({ folder: { from: null, to: 'Archive' } });
      // Lena and Omar also come off Contracts' own list, as folder.person_removed entries.
      const started = (
        await readAuditLog(harness.url, harness.cookie, `causedBy=${entry?.id ?? ''}`)
      )
        .filter(({ activity }) => activity === 'document.person_removed')
        .map(({ activity, subject, details }) => [activity, subject, details]);
      expect(started).toHaveLength(2);
      expect(started).toEqual(
        expect.arrayContaining([
          ['document.person_removed', salary(), { person: 'Lena Weber', level: 'view' }],
          ['document.person_removed', salary(), { person: 'Omar Haddad', level: 'edit' }],
        ]),
      );
    });
  });
});
