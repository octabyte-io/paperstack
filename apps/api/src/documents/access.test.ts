import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addContractsPeople,
  buildContractsWorld,
  type ContractsPeople,
  type ContractsWorld,
  documentAccessCalls,
  json,
  nameOn,
} from '../testing/contracts-world.js';
import { callApi } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

// "Contracts" is open and names Sara (Manage access), Omar (Can edit) and Lena (Can view); Ali and
// Vic, a Viewer, are named nowhere, so they get the Default level, Can delete (Vic up to Can
// download). "Salary agreement" sits in Contracts.
describe('a document’s access: /api/v1/documents/:id/access', () => {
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
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Who can see Contracts, A to Z, with the most each may get on a document there. */
  const contractsPeople = () => [
    { user: people.ali.user, maxLevel: 'delete', limitedBy: 'folder' },
    { user: people.lena.user, maxLevel: 'view', limitedBy: 'folder' },
    { user: people.omar.user, maxLevel: 'edit', limitedBy: 'folder' },
    { user: people.sara.user, maxLevel: 'manage', limitedBy: 'folder' },
    { user: people.vic.user, maxLevel: 'download', limitedBy: 'role' },
  ];
  const contractsFolder = () => ({
    id: world.contracts,
    name: 'Contracts',
    people: contractsPeople(),
    ownerAndAdmins: 2,
  });
  const limitToSara = (level = 'edit') =>
    calls.setLimited(world.salary, {
      limited: true,
      people: [{ userId: people.sara.userId, level }],
    });
  /** The rows of document `id`'s people, as `[user id, level]`. */
  const rowsOf = async (id = world.salary) =>
    (
      await harness.sql(
        `select m.user_id::text, p.level from document_people p
         join memberships m on m.id = p.membership_id where p.document_id = $1 order by m.user_id`,
        [id],
      )
    ).map(({ user_id, level }) => [String(user_id), String(level)]);

  it('starts a document following its folder, naming nobody, with who can see the folder', async () => {
    expect(json(await calls.read(world.salary))).toEqual({
      status: 200,
      body: { limited: false, people: [], folder: contractsFolder() },
    });
  });

  it('reads a document at the top with the whole organization at the Default level', async () => {
    const { body } = json(await calls.read(world.handbook));

    expect(body).toEqual({
      limited: false,
      people: [],
      folder: {
        id: null,
        name: null,
        people: [
          { user: people.ali.user, maxLevel: 'delete', limitedBy: 'folder' },
          { user: people.lena.user, maxLevel: 'delete', limitedBy: 'folder' },
          { user: people.omar.user, maxLevel: 'delete', limitedBy: 'folder' },
          { user: people.sara.user, maxLevel: 'delete', limitedBy: 'folder' },
          { user: people.vic.user, maxLevel: 'download', limitedBy: 'role' },
        ],
        ownerAndAdmins: 2,
      },
    });
  });

  it('limits a document to the people sent, hiding it from everyone else like a missing one', async () => {
    const before = await calls.document(unknownId, people.ali.cookie);

    expect(json(await limitToSara())).toEqual({
      status: 200,
      body: {
        limited: true,
        people: [{ user: people.sara.user, level: 'edit', savedLevel: 'edit' }],
        folder: contractsFolder(),
      },
    });
    expect(await calls.document(world.salary, people.ali.cookie)).toEqual(before);
    expect(await calls.document(world.salary, people.omar.cookie)).toEqual(before);
    for (const who of [people.sara, people.ada]) {
      expect(json(await calls.document(world.salary, who.cookie)).status).toBe(200);
    }
    const list = await callApi(harness.url, people.ali.cookie, 'GET', '/api/v1/documents');
    expect(list.text).not.toContain(world.salary);
  });

  it('starts limiting with nobody when no people are sent, leaving it to the Owner and Admins', async () => {
    const answer = json(await calls.setLimited(world.salary, { limited: true }));

    expect(answer.body).toMatchObject({ limited: true, people: [] });
    expect(json(await calls.document(world.salary, people.sara.cookie)).status).toBe(404);
    expect(json(await calls.document(world.salary, people.ada.cookie)).status).toBe(200);
  });

  it('lets a Member manager start the list with only themselves, so they keep it', async () => {
    const started = await calls.setLimited(
      world.salary,
      { limited: true, people: [{ userId: people.sara.userId, level: 'manage' }] },
      people.sara.cookie,
    );

    expect(json(started).body).toMatchObject({
      limited: true,
      people: [{ user: people.sara.user, level: 'manage', savedLevel: 'manage' }],
    });
    expect(json(await calls.read(world.salary, people.sara.cookie)).status).toBe(200);
  });

  it('lets a Member manager limit without themselves, losing it at once', async () => {
    const limited = await calls.setLimited(world.salary, { limited: true }, people.sara.cookie);

    expect(json(limited).body).toMatchObject({ limited: true, people: [] });
    expect(json(await calls.read(world.salary, people.sara.cookie)).status).toBe(404);
  });

  it('follows the folder again, clearing the list, so limiting later starts fresh', async () => {
    await limitToSara();

    expect(json(await calls.setLimited(world.salary, { limited: false })).body).toEqual({
      limited: false,
      people: [],
      folder: contractsFolder(),
    });
    expect(await rowsOf()).toEqual([]);
    expect(json(await calls.document(world.salary, people.ali.cookie)).status).toBe(200);
    expect(json(await calls.setLimited(world.salary, { limited: true })).body).toMatchObject({
      limited: true,
      people: [],
    });
  });

  it('leaves a document already as asked as it is', async () => {
    await limitToSara();
    const again = await calls.setLimited(world.salary, { limited: true, people: [] });

    expect(json(again).body).toMatchObject({
      people: [{ user: people.sara.user, level: 'edit', savedLevel: 'edit' }],
    });
  });

  it('names someone, changes their level and takes them off, one at a time', async () => {
    await limitToSara();

    expect(json(await calls.name(world.salary, people.lena.userId, 'view')).body.people).toEqual([
      { user: people.lena.user, level: 'view', savedLevel: 'view' },
      { user: people.sara.user, level: 'edit', savedLevel: 'edit' },
    ]);
    expect(
      json(await calls.name(world.salary, people.sara.userId, 'download')).body.people,
    ).toEqual([
      { user: people.lena.user, level: 'view', savedLevel: 'view' },
      { user: people.sara.user, level: 'download', savedLevel: 'download' },
    ]);
    expect(json(await calls.unname(world.salary, people.lena.userId)).body.people).toEqual([
      { user: people.sara.user, level: 'download', savedLevel: 'download' },
    ]);
    expect(json(await calls.unname(world.salary, people.ali.userId)).body.people).toEqual([
      { user: people.sara.user, level: 'download', savedLevel: 'download' },
    ]);
  });

  it('keeps an emptied list limited, leaving the document to the Owner and Admins', async () => {
    await limitToSara();
    const emptied = json(await calls.unname(world.salary, people.sara.userId));

    expect(emptied.body).toMatchObject({ limited: true, people: [] });
    expect(json(await calls.document(world.salary, people.sara.cookie)).status).toBe(404);
  });

  it('gives a named person the lowest of role, folder level and document level, capped live', async () => {
    await limitToSara('edit');
    const saraLevel = async () =>
      json(await calls.document(world.salary, people.sara.cookie)).body.level;

    expect(await saraLevel()).toBe('edit');
    await nameOn(harness, world.contracts, people.sara.userId, 'view');
    expect(await saraLevel()).toBe('view');
    expect(json(await calls.read(world.salary)).body.people).toEqual([
      { user: people.sara.user, level: 'view', savedLevel: 'edit' },
    ]);
    await nameOn(harness, world.contracts, people.sara.userId, 'manage');
    expect(await saraLevel()).toBe('edit');
  });

  it('takes back a saved level above the folder level, as an Undo sends it, capped live', async () => {
    await limitToSara('edit');
    await nameOn(harness, world.contracts, people.sara.userId, 'view');
    const saraLevel = async () =>
      json(await calls.document(world.salary, people.sara.cookie)).body.level;

    await calls.unname(world.salary, people.sara.userId);
    expect(json(await calls.name(world.salary, people.sara.userId, 'edit')).status).toBe(200);
    await calls.name(world.salary, people.sara.userId, 'download');
    expect(json(await calls.name(world.salary, people.sara.userId, 'edit')).status).toBe(200);
    await calls.setLimited(world.salary, { limited: false });
    const relimited = await calls.setLimited(world.salary, {
      limited: true,
      people: [{ userId: people.sara.userId, level: 'edit' }],
    });

    expect(json(relimited).status).toBe(200);
    expect(await rowsOf()).toEqual([[people.sara.userId, 'edit']]);
    expect(await saraLevel()).toBe('view');
    await nameOn(harness, world.contracts, people.sara.userId, 'manage');
    expect(await saraLevel()).toBe('edit');
  });

  it('tells everyone who sees a document whether it is limited, and only managers who is on it', async () => {
    await calls.setLimited(world.salary, {
      limited: true,
      people: [{ userId: people.omar.userId, level: 'view' }],
    });
    const omar = json(await calls.document(world.salary, people.omar.cookie));
    const payslip = json(await calls.document(world.payslip, people.sara.cookie));

    expect([omar.body.limited, omar.body.level, payslip.body.limited]).toEqual([
      true,
      'view',
      false,
    ]);
    expect(json(await calls.read(world.salary, people.omar.cookie)).body).toMatchObject({
      code: 'level_too_low',
    });
  });

  it('marks a deactivated person on the list, who keeps their place', async () => {
    await limitToSara();
    await harness.sql('update memberships set deactivated_at = now() where id = $1', [
      people.sara.membershipId,
    ]);

    expect(json(await calls.read(world.salary)).body.people).toEqual([
      { user: { ...people.sara.user, deactivated: true }, level: 'edit', savedLevel: 'edit' },
    ]);
    await harness.sql('update memberships set deactivated_at = null where id = $1', [
      people.sara.membershipId,
    ]);
  });

  it('refuses naming one person on a document that follows its folder (document_not_limited)', async () => {
    for (const answer of [
      await calls.name(world.salary, people.sara.userId, 'view'),
      await calls.unname(world.salary, people.sara.userId),
    ]) {
      expect(json(answer)).toEqual({
        status: 409,
        body: {
          type: 'about:blank',
          title: 'Conflict',
          status: 409,
          code: 'document_not_limited',
          detail: 'This document follows its folder, so it names nobody. Limit it first.',
        },
      });
    }
    expect(await rowsOf()).toEqual([]);
  });
});
