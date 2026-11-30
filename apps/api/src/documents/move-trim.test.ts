import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addContractsPeople,
  buildContractsWorld,
  type ContractsPeople,
  type ContractsWorld,
  json,
  nameOn,
} from '../testing/contracts-world.js';
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

// "Contracts" is open and names Sara (Manage access), Omar (Can edit) and Lena (Can view); Ali is
// named nowhere, so he gets the Default level, Can delete. "HR" is limited to Sara (Can delete).
// Each test also makes "Archive", limited to Sara and Ali (Can delete). "Salary agreement" sits
// in Contracts and is limited to Sara (Manage access), Ali (Can delete) and Lena (Can view).
describe('moving a limited document trims its list, with a warning first', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: ContractsPeople;
  let world: ContractsWorld;
  let archive: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    people = await addContractsPeople(harness);
  });

  beforeEach(async () => {
    await harness.sql('update memberships set deactivated_at = null');
    world = await buildContractsWorld(harness, people);
    const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name: 'Archive',
      parentId: null,
    });
    archive = (JSON.parse(made.text) as { id: string }).id;
    await limitFolder(harness.url, harness.cookie, archive, [
      people.sara.userId,
      people.ali.userId,
    ]);
    await limitDocument(harness.url, harness.cookie, world.salary, [
      { userId: people.sara.userId, level: 'manage' },
      { userId: people.ali.userId, level: 'delete' },
      { userId: people.lena.userId, level: 'view' },
    ]);
  });

  afterAll(async () => {
    await harness.stop();
  });

  const patch = (id: string, body: unknown, cookie = harness.cookie) =>
    callApi(harness.url, cookie, 'PATCH', `/api/v1/documents/${id}`, body);
  const moveFolder = (id: string, body: unknown, cookie = harness.cookie) =>
    callApi(harness.url, cookie, 'PATCH', `/api/v1/folders/${id}`, body);

  /** The names of the people document `id` names, A to Z, with their saved levels. */
  const rowsOf = async (id = world.salary) =>
    (
      await harness.sql(
        `select u.name, p.level from document_people p
         join memberships m on m.id = p.membership_id join users u on u.id = m.user_id
         where p.document_id = $1 order by u.name`,
        [id],
      )
    ).map(({ name, level }) => [String(name), String(level)]);
  /** Takes membership `membershipId` off document `id`'s list. */
  const unname = (id: string, membershipId: string) =>
    harness.sql('delete from document_people where document_id = $1 and membership_id = $2', [
      id,
      membershipId,
    ]);
  const placeOf = async (id = world.salary) =>
    (await harness.sql('select folder_id::text as folder from documents where id = $1', [id]))[0]
      ?.folder ?? null;
  const salaryNamed = [
    ['Ali Raza', 'delete'],
    ['Lena Weber', 'view'],
    ['Sara Khan', 'manage'],
  ];

  describe('a document move', () => {
    it('refuses a move that would trim someone, naming them to a manager of the document', async () => {
      const answer = json(await patch(world.salary, { folderId: archive }, people.sara.cookie));

      expect(answer).toMatchObject({
        status: 409,
        body: {
          code: 'people_would_lose_access',
          losingAccess: [
            { id: world.salary, title: 'Salary agreement', people: [people.lena.user] },
          ],
        },
      });
      expect(await rowsOf()).toEqual(salaryNamed);
      expect(await placeOf()).toBe(world.contracts);
    });

    it('tells a mover who doesn’t manage the document only that someone would lose access', async () => {
      const answer = await patch(world.salary, { folderId: archive }, people.ali.cookie);

      expect(answer.status).toBe(409);
      expect(json(answer).body.losingAccess).toEqual([
        { id: world.salary, title: 'Salary agreement', someone: true },
      ]);
      expect(answer.text).not.toContain('Lena');
    });

    it('moves and trims whoever must go when sent again with trimAccess', async () => {
      const answer = json(
        await patch(world.salary, { folderId: archive, trimAccess: true }, people.ali.cookie),
      );

      expect(answer).toMatchObject({ status: 200, body: { folder: { id: archive } } });
      expect(await rowsOf()).toEqual([
        ['Ali Raza', 'delete'],
        ['Sara Khan', 'manage'],
      ]);
    });

    it('caps a level above what the new folder gives on every check, without rewriting it', async () => {
      await patch(world.salary, { folderId: archive, trimAccess: true });

      // Archive gives Sara Can delete: her saved Manage access stays, capped.
      expect(await rowsOf()).toContainEqual(['Sara Khan', 'manage']);
      const seen = json(
        await callApi(harness.url, people.sara.cookie, 'GET', `/api/v1/documents/${world.salary}`),
      );
      expect(seen.body.level).toBe('delete');
    });

    it('lets anyone who may move a limited document move it, even where more people see the folder', async () => {
      await limitDocument(harness.url, harness.cookie, world.payslip, [
        { userId: people.sara.userId, level: 'delete' },
      ]);

      const answer = await patch(world.payslip, { folderId: world.contracts }, people.sara.cookie);

      expect(answer.status).toBe(200);
      expect(await rowsOf(world.payslip)).toEqual([['Sara Khan', 'delete']]);
    });

    it('never counts the Owner, Admins or deactivated people, and moves without asking', async () => {
      await unname(world.salary, people.ali.membershipId);
      await harness.sql(
        `insert into document_people (document_id, membership_id, level) values ($1, $2, 'view')`,
        [world.salary, people.ada.membershipId],
      );
      await harness.sql('update memberships set deactivated_at = now() where id = $1', [
        people.lena.membershipId,
      ]);

      const answer = await patch(world.salary, { folderId: world.hr }, people.sara.cookie);

      expect(answer.status).toBe(200);
      expect(await rowsOf()).toEqual([
        ['Ada Admin', 'view'],
        ['Sara Khan', 'manage'],
      ]);
    });

    it('keeps the list unchanged when moved to the top', async () => {
      const answer = await patch(world.salary, { folderId: null }, people.sara.cookie);

      expect(answer.status).toBe(200);
      expect(await rowsOf()).toEqual(salaryNamed);
    });

    it('restores nobody when moved back, and an emptied list stays limited', async () => {
      await unname(world.salary, people.sara.membershipId);
      await unname(world.salary, people.ali.membershipId);
      expect((await patch(world.salary, { folderId: world.hr, trimAccess: true })).status).toBe(
        200,
      );

      expect((await patch(world.salary, { folderId: world.contracts })).status).toBe(200);

      expect(await rowsOf()).toEqual([]);
      const seen = json(
        await callApi(harness.url, harness.cookie, 'GET', `/api/v1/documents/${world.salary}`),
      );
      expect(seen.body.limited).toBe(true);
      const byLena = await callApi(
        harness.url,
        people.lena.cookie,
        'GET',
        `/api/v1/documents/${world.salary}`,
      );
      expect(byLena.status).toBe(404);
    });

    it('keeps an edit and a move all or nothing', async () => {
      const answer = await patch(
        world.salary,
        { title: 'Renamed', folderId: archive },
        people.sara.cookie,
      );

      expect(answer.status).toBe(409);
      const [row] = await harness.sql('select title from documents where id = $1', [world.salary]);
      expect(row?.title).toBe('Salary agreement');
      expect(await placeOf()).toBe(world.contracts);
    });

    it('takes trimAccess on an edit that moves nothing, changing nothing about access', async () => {
      const answer = await patch(world.salary, { title: 'Renamed', trimAccess: true });

      expect(answer.status).toBe(200);
      expect(await rowsOf()).toEqual(salaryNamed);
    });
  });

  describe('a folder move', () => {
    /** "Deals" in Contracts, holding NDA, Offer and Secret, all limited. */
    const buildDeals = async () => {
      const made = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
        name: 'Deals',
        parentId: world.contracts,
      });
      const deals = (JSON.parse(made.text) as { id: string }).id;
      const upload = async (name: string) =>
        String(
          (
            await harness.upload(
              [filePart(`${name}.txt`, `The text of ${name}`, 'text/plain')],
              `?folder=${deals}`,
            )
          ).body.id,
        );
      const nda = await upload('NDA');
      const offer = await upload('Offer');
      const secret = await upload('Secret');
      // Sara manages NDA, holds Can delete on Offer and can't see Secret.
      await limitDocument(harness.url, harness.cookie, nda, [
        { userId: people.sara.userId, level: 'manage' },
        { userId: people.omar.userId, level: 'edit' },
      ]);
      await limitDocument(harness.url, harness.cookie, offer, [
        { userId: people.sara.userId, level: 'delete' },
        { userId: people.lena.userId, level: 'view' },
      ]);
      await limitDocument(harness.url, harness.cookie, secret, [
        { userId: people.omar.userId, level: 'edit' },
      ]);
      return { deals, nda, offer, secret };
    };

    it('refuses with one list of the limited documents the mover sees that would lose people', async () => {
      const { deals, nda, offer, secret } = await buildDeals();

      const answer = await moveFolder(deals, { parentId: world.hr }, people.sara.cookie);

      expect(answer.status).toBe(409);
      const { body } = json(answer);
      expect(body.code).toBe('people_would_lose_access');
      expect(body.losingAccess).toEqual([
        { id: nda, title: 'NDA', people: [people.omar.user] },
        { id: offer, title: 'Offer', someone: true },
      ]);
      expect(answer.text).not.toContain(secret);
      expect(answer.text).not.toContain('Secret');
      const [row] = await harness.sql('select parent_id::text from folders where id = $1', [deals]);
      expect(row?.parent_id).toBe(world.contracts);
      expect(await rowsOf(nda)).toEqual([
        ['Omar Haddad', 'edit'],
        ['Sara Khan', 'manage'],
      ]);
    });

    it('moves and trims every document inside, hidden ones silently, on one trimAccess', async () => {
      const { deals, nda, offer, secret } = await buildDeals();

      const answer = await moveFolder(
        deals,
        { parentId: world.hr, trimAccess: true },
        people.sara.cookie,
      );

      expect(answer.status).toBe(200);
      expect(await rowsOf(nda)).toEqual([['Sara Khan', 'manage']]);
      expect(await rowsOf(offer)).toEqual([['Sara Khan', 'delete']]);
      expect(await rowsOf(secret)).toEqual([]);
      const [kept] = await harness.sql('select limited from documents where id = $1', [secret]);
      expect(kept?.limited).toBe(true);
    });

    it('moves without asking when only hidden documents would lose people', async () => {
      const { deals, nda, offer, secret } = await buildDeals();
      await unname(nda, people.omar.membershipId);
      await unname(offer, people.lena.membershipId);

      const answer = await moveFolder(deals, { parentId: world.hr }, people.sara.cookie);

      expect(answer.status).toBe(200);
      expect(await rowsOf(secret)).toEqual([]);
    });

    it('changes nothing about documents on a rename', async () => {
      const { deals, nda } = await buildDeals();
      await nameOn(harness, world.contracts, people.sara.userId, 'manage');

      const answer = await moveFolder(deals, { name: 'Old deals' }, people.sara.cookie);

      expect(answer.status).toBe(200);
      expect(await rowsOf(nda)).toEqual([
        ['Omar Haddad', 'edit'],
        ['Sara Khan', 'manage'],
      ]);
    });
  });
});
