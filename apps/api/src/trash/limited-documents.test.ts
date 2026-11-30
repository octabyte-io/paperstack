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
import { callApi, limitDocument, limitFolder } from '../testing/folder-access.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

interface TrashItem {
  id: string;
  leftToOwnerAndAdmins: boolean;
  limited: boolean;
  peopleWithAccess: { id: string; name: string; deactivated: boolean }[] | null;
}

// "Contracts" is open and names Sara (Manage access), Omar (Can edit) and Lena (Can view); Ali is
// named nowhere, so he holds the Default level, Can delete. "Salary agreement" in Contracts is
// limited to Sara (Can delete) and Omar (Can edit): only Sara may delete it.
describe('the trash follows a limited document’s own rule', () => {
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
    await limitDocument(harness.url, harness.cookie, world.salary, [
      { userId: people.sara.userId, level: 'delete' },
      { userId: people.omar.userId, level: 'edit' },
    ]);
  });

  afterAll(async () => {
    await harness.stop();
  });

  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    callApi(harness.url, cookie, method, path, body);

  const trashOf = async (cookie: string) => {
    const answer = await call(cookie, 'GET', '/api/v1/trash');
    expect(answer.status).toBe(200);
    return (JSON.parse(answer.text) as { items: TrashItem[] }).items;
  };
  const idsIn = async (cookie: string) => (await trashOf(cookie)).map((item) => item.id).sort();
  const restore = (id: string, cookie = harness.cookie) =>
    call(cookie, 'POST', `/api/v1/trash/${id}/restore`);
  const trash = async (id: string, cookie = harness.cookie) => {
    expect((await call(cookie, 'DELETE', `/api/v1/documents/${id}`)).status).toBe(204);
  };

  /** The rows of Salary agreement's people, as `[user id, level]`, A to Z by user id. */
  const rowsOf = async (id = world.salary) =>
    (
      await harness.sql(
        `select m.user_id::text, p.level from document_people p
         join memberships m on m.id = p.membership_id where p.document_id = $1 order by m.user_id`,
        [id],
      )
    ).map(({ user_id, level }) => [String(user_id), String(level)]);
  const salaryRows = () =>
    [
      [people.sara.userId, 'delete'],
      [people.omar.userId, 'edit'],
    ].sort(([a = ''], [b = '']) => a.localeCompare(b));

  /** Document `id` as `cookie`'s holder reads it: its status, and its rule and level when seen. */
  async function seen(id: string, cookie: string) {
    const { status, body } = json(await calls.document(id, cookie));
    return status === 200 ? { status, limited: body.limited, level: body.level } : { status };
  }

  describe('trashed on its own', () => {
    beforeEach(async () => {
      await trash(world.salary, people.sara.cookie);
    });

    it('shows only to people whose lowest of role, folder and document level is Delete', async () => {
      expect(await idsIn(people.sara.cookie)).toEqual([world.salary]);
      expect(await idsIn(people.omar.cookie)).toEqual([]);
      expect(await idsIn(people.lena.cookie)).toEqual([]);
      expect(await idsIn(people.ali.cookie)).toEqual([]);
      expect(await idsIn(people.ada.cookie)).toEqual([world.salary]);
      const [item] = await trashOf(harness.cookie);
      expect(item).toMatchObject({ limited: true, leftToOwnerAndAdmins: false });
      expect(item?.peopleWithAccess).toBeNull();
    });

    it('answers restoring as Ali, off its list, with the same 404 as a missing document', async () => {
      const missing = await restore(unknownId, people.ali.cookie);
      const hidden = await restore(world.salary, people.ali.cookie);

      expect(missing.status).toBe(404);
      expect(hidden).toEqual(missing);
      expect(await idsIn(harness.cookie)).toEqual([world.salary]);
    });

    it('answers restoring as Omar, on its list at Can edit, with the same 404 as a missing document', async () => {
      const missing = await restore(unknownId, people.omar.cookie);
      const hidden = await restore(world.salary, people.omar.cookie);

      expect(missing.status).toBe(404);
      expect(hidden).toEqual(missing);
      expect(await idsIn(harness.cookie)).toEqual([world.salary]);
    });

    it('keeps its list while trashed, and restores for Sara back where it was, still limited', async () => {
      expect(await rowsOf()).toEqual(salaryRows());

      expect((await restore(world.salary, people.sara.cookie)).status).toBe(204);

      expect(await rowsOf()).toEqual(salaryRows());
      expect(await seen(world.salary, people.sara.cookie)).toEqual({
        status: 200,
        limited: true,
        level: 'delete',
      });
      expect(await seen(world.salary, people.omar.cookie)).toMatchObject({ level: 'edit' });
      expect(await seen(world.salary, people.ali.cookie)).toEqual({ status: 404 });
    });

    it('follows folder changes while trashed: a lower folder level caps Sara, raising it back restores her', async () => {
      await nameOn(harness, world.contracts, people.sara.userId, 'edit');
      expect(await idsIn(people.sara.cookie)).toEqual([]);
      expect(await restore(world.salary, people.sara.cookie)).toEqual(
        await restore(unknownId, people.sara.cookie),
      );

      await nameOn(harness, world.contracts, people.sara.userId, 'manage');
      expect(await idsIn(people.sara.cookie)).toEqual([world.salary]);
    });

    it('follows folder changes while trashed: losing Contracts hides it from Sara like a missing one', async () => {
      await limitFolder(harness.url, harness.cookie, world.contracts, []);
      const path = `/api/v1/folders/${world.contracts}/access/people/${people.sara.userId}`;
      expect((await call(harness.cookie, 'DELETE', path)).status).toBe(200);

      expect(await idsIn(people.sara.cookie)).toEqual([]);
      const missing = await restore(unknownId, people.sara.cookie);
      expect(await restore(world.salary, people.sara.cookie)).toEqual(missing);
    });
  });

  it('answers trashing it as Ali, off its list, with the same 404 as a missing document', async () => {
    const missing = await call(people.ali.cookie, 'DELETE', `/api/v1/documents/${unknownId}`);
    const hidden = await call(people.ali.cookie, 'DELETE', `/api/v1/documents/${world.salary}`);

    expect(missing.status).toBe(404);
    expect(hidden).toEqual(missing);
    expect(await idsIn(harness.cookie)).toEqual([]);
  });

  describe('after its folder is deleted', () => {
    let lease: string;

    beforeEach(async () => {
      const uploaded = await harness.upload(
        [filePart('Lease.txt', 'The lease', 'text/plain')],
        `?folder=${world.contracts}`,
      );
      lease = String(uploaded.body.id);
      expect(
        (await call(harness.cookie, 'DELETE', `/api/v1/folders/${world.contracts}`)).status,
      ).toBe(204);
    });

    it('is left to the Owner and Admins, naming its people, while a document following the open folder is not', async () => {
      const items = await trashOf(people.ada.cookie);

      expect(items.find((item) => item.id === world.salary)).toMatchObject({
        leftToOwnerAndAdmins: true,
        limited: true,
        peopleWithAccess: [people.omar.user, people.sara.user],
      });
      expect(items.find((item) => item.id === lease)).toMatchObject({
        leftToOwnerAndAdmins: false,
        limited: false,
        peopleWithAccess: null,
      });
      expect(await idsIn(people.sara.cookie)).toEqual([lease]);
      expect(await idsIn(people.ali.cookie)).toEqual([lease]);
      expect(await restore(world.salary, people.sara.cookie)).toEqual(
        await restore(unknownId, people.sara.cookie),
      );
    });

    it('restores to the top still limited, with its list and levels', async () => {
      expect((await restore(world.salary, people.ada.cookie)).status).toBe(204);

      expect(await rowsOf()).toEqual(salaryRows());
      const { body } = json(await calls.document(world.salary));
      expect(body).toMatchObject({ folder: null, limited: true });
      expect(await seen(world.salary, people.sara.cookie)).toEqual({
        status: 200,
        limited: true,
        level: 'delete',
      });
      expect(await seen(world.salary, people.omar.cookie)).toMatchObject({ level: 'edit' });
      expect(await seen(world.salary, people.ali.cookie)).toEqual({ status: 404 });
      expect(await seen(world.salary, people.lena.cookie)).toEqual({ status: 404 });
    });
  });

  it('leaves a limited document already in the trash to the Owner and Admins when its folder is deleted', async () => {
    await trash(world.salary);
    expect(
      (await call(harness.cookie, 'DELETE', `/api/v1/folders/${world.contracts}`)).status,
    ).toBe(204);

    expect(await trashOf(harness.cookie)).toMatchObject([
      { id: world.salary, leftToOwnerAndAdmins: true, limited: true },
    ]);
    expect(await idsIn(people.sara.cookie)).toEqual([]);
  });
});
