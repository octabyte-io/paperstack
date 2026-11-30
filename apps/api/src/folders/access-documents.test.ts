import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addContractsPeople,
  buildContractsWorld,
  type ContractsPeople,
  type ContractsWorld,
  json,
  nameOn,
} from '../testing/contracts-world.js';
import { callApi, limitDocument } from '../testing/folder-access.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

// "Contracts" names Sara (Manage access), Omar (Can edit) and Lena (Can view); "Leases" sits in it,
// naming nobody. "Salary agreement" in Contracts is limited to Omar and Lena, "Signed lease" in
// Leases to Sara and Omar, and "Old lease" in Leases, in the trash, to Omar. "Handbook" at the top
// follows the top.
describe('folder access changes and the limited documents inside', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: ContractsPeople;
  let world: ContractsWorld & { leases: string; signedLease: string; oldLease: string };

  beforeAll(async () => {
    harness = await startUploadHarness();
    people = await addContractsPeople(harness);
  });

  beforeEach(async () => {
    const built = await buildContractsWorld(harness, people);
    const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Leases',
      parentId: built.contracts,
    });
    const leases = (JSON.parse(made.text) as { id: string }).id;
    const upload = async (name: string) =>
      String(
        (
          await harness.upload(
            [filePart(name, `The text of ${name}`, 'text/plain')],
            `?folder=${leases}`,
          )
        ).body.id,
      );
    world = {
      ...built,
      leases,
      signedLease: await upload('Signed lease.txt'),
      oldLease: await upload('Old lease.txt'),
    };
    const at = (who: 'sara' | 'omar' | 'lena', level: 'view' | 'edit') => ({
      userId: people[who].userId,
      level,
    });
    await limitDocument(harness.url, harness.cookie, world.salary, [
      at('omar', 'edit'),
      at('lena', 'view'),
    ]);
    await limitDocument(harness.url, harness.cookie, world.signedLease, [
      at('sara', 'edit'),
      at('omar', 'edit'),
    ]);
    await limitDocument(harness.url, harness.cookie, world.oldLease, [at('omar', 'edit')]);
    const trashed = await callApi(
      harness.url,
      harness.cookie,
      'DELETE',
      `/api/v1/documents/${world.oldLease}`,
    );
    expect(trashed.status).toBe(204);
  });

  afterAll(async () => {
    await harness.stop();
  });

  const access = (id: string) => `/api/v1/folders/${id}/access`;
  const limit = (id: string, limited: boolean) =>
    callApi(harness.url, harness.cookie, 'PUT', `${access(id)}/limited`, { limited });
  const remove = (id: string, userId: string) =>
    callApi(harness.url, harness.cookie, 'DELETE', `${access(id)}/people/${userId}`);

  /** Every document's people, as `"<title>: <name> <level>"`, A to Z. */
  const rows = async () =>
    (
      await harness.sql(
        `select d.title, u.name, p.level from document_people p
         join documents d on d.id = p.document_id
         join memberships m on m.id = p.membership_id join users u on u.id = m.user_id
         order by 1, 2`,
      )
    ).map(({ title, name, level }) => `${String(title)}: ${String(name)} ${String(level)}`);

  const everyRow = [
    'Old lease: Omar Haddad edit',
    'Salary agreement: Lena Weber view',
    'Salary agreement: Omar Haddad edit',
    'Signed lease: Omar Haddad edit',
    'Signed lease: Sara Khan edit',
  ];

  it('takes someone removed from a limited folder off its limited documents, trashed and nested too', async () => {
    expect((await limit(world.contracts, true)).status).toBe(200);

    expect((await remove(world.contracts, people.omar.userId)).status).toBe(200);

    expect(await rows()).toEqual([
      'Salary agreement: Lena Weber view',
      'Signed lease: Sara Khan edit',
    ]);
  });

  it('gives nothing back when the folder is given back', async () => {
    await limit(world.contracts, true);
    await remove(world.contracts, people.omar.userId);

    await nameOn(harness, world.contracts, people.omar.userId, 'edit');

    expect(await rows()).toEqual([
      'Salary agreement: Lena Weber view',
      'Signed lease: Sara Khan edit',
    ]);
    const read = await callApi(
      harness.url,
      people.omar.cookie,
      'GET',
      `/api/v1/documents/${world.salary}`,
    );
    expect(read.status).toBe(404);
  });

  it('takes everyone left out of a newly limited folder off the limited documents inside', async () => {
    await nameOn(harness, world.leases, people.sara.userId, 'edit');

    expect((await limit(world.leases, true)).status).toBe(200);

    expect(await rows()).toEqual([
      'Salary agreement: Lena Weber view',
      'Salary agreement: Omar Haddad edit',
      'Signed lease: Sara Khan edit',
    ]);
  });

  it('keeps the rows of someone removed from an open folder, which they still see', async () => {
    expect((await remove(world.contracts, people.omar.userId)).status).toBe(200);

    expect(await rows()).toEqual(everyRow);
  });

  it('caps a document level by a lowered folder level live, and gives it back when raised', async () => {
    const levelOf = async () =>
      json(
        await callApi(harness.url, people.omar.cookie, 'GET', `/api/v1/documents/${world.salary}`),
      ).body.level;

    await nameOn(harness, world.contracts, people.omar.userId, 'view');
    expect(await levelOf()).toBe('view');

    await nameOn(harness, world.contracts, people.omar.userId, 'manage');
    expect(await levelOf()).toBe('edit');
    expect(await rows()).toEqual(everyRow);
  });

  it('lists in inner the limited documents inside, after the limited folders, with their people', async () => {
    await nameOn(harness, world.leases, people.sara.userId, 'edit');
    await limit(world.leases, true);
    const person = (who: 'sara' | 'omar' | 'lena', level: string) => ({
      user: people[who].user,
      level,
    });

    const { body } = json(
      await callApi(harness.url, harness.cookie, 'GET', access(world.contracts)),
    );

    expect(body.inner).toEqual([
      { folder: { id: world.leases, name: 'Leases' }, people: [person('sara', 'edit')] },
      {
        document: { id: world.salary, title: 'Salary agreement' },
        people: [person('lena', 'view'), person('omar', 'edit')],
      },
      {
        document: { id: world.signedLease, title: 'Signed lease' },
        people: [person('sara', 'edit')],
      },
    ]);
  });

  it('leaves out of inner the limited documents the reader can’t see', async () => {
    const { status, body } = json(
      await callApi(harness.url, people.sara.cookie, 'GET', access(world.contracts)),
    );

    expect(status).toBe(200);
    expect(body.inner).toEqual([
      {
        document: { id: world.signedLease, title: 'Signed lease' },
        people: [
          { user: people.omar.user, level: 'edit' },
          { user: people.sara.user, level: 'edit' },
        ],
      },
    ]);
  });
});
