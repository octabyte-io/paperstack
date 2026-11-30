import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AdminsAsMembers } from '../testing/admins-as-members.js';
import {
  addLevelAdmins,
  addLevelPeople,
  buildFinanceWorld,
  type FinanceWorld,
  type LevelPeople,
  nameAt,
} from '../testing/finance-world.js';
import { callApi } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';

const levelTooLow = {
  code: 'level_too_low',
  detail: "Your level in this folder doesn't allow this.",
};

// "Finance" is open and names a Member (and an Admin, whose saved level counts) at each level; the
// Default level is Delete. "Reports" sits inside Finance, "Archive" at the top, both naming nobody.
describe('folder changes and levels', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: LevelPeople;
  let admins: LevelPeople['at'];
  let world: FinanceWorld & { reports: string; archive: string };

  beforeAll(async () => {
    const sight = { made: undefined as AdminsAsMembers | undefined };
    harness = await startUploadHarness({
      makeSight: (url) => (sight.made = new AdminsAsMembers(url)),
    });
    if (!sight.made) throw new Error('No stand-in sight');
    people = await addLevelPeople(harness);
    admins = await addLevelAdmins(harness, sight.made);
  });

  beforeEach(async () => {
    const finance = await buildFinanceWorld(harness, people);
    world = {
      ...finance,
      reports: await make(harness.cookie, 'Reports', finance.finance),
      archive: await make(harness.cookie, 'Archive', null),
    };
    await nameAt(harness, world.finance, admins.delete.membershipId, 'delete');
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Makes folder `name` in `parentId` as `cookie` and answers its id. */
  async function make(cookie: string, name: string, parentId: string | null): Promise<string> {
    const made = await callApi(harness.url, cookie, 'POST', '/api/v1/folders', { name, parentId });
    if (made.status !== 201) throw new Error(`Making ${name} answered ${String(made.status)}`);
    return (JSON.parse(made.text) as { id: string }).id;
  }

  /** Who is named on which folder, at which level. */
  const entries = () =>
    harness.sql(
      'select folder_id::text, membership_id::text, level from folder_people order by 1, 2, 3',
    );

  /** What a refused delete could have changed: every document and folder, and the audit log. */
  const snapshot = () =>
    harness.sql(
      `select (select json_agg(d order by id) from documents d) as documents,
              (select json_agg(f order by id) from folders f) as folders,
              (select count(*)::int from audit_entries) as entries`,
    );

  /** `PATCH /api/v1/folders/:id` as `cookie`, with its answer's body read as JSON. */
  async function patch(cookie: string, id: string, body: unknown) {
    const answer = await callApi(harness.url, cookie, 'PATCH', `/api/v1/folders/${id}`, body);
    return { status: answer.status, body: JSON.parse(answer.text) as Record<string, unknown> };
  }

  describe('a new folder', () => {
    it('names nobody and follows its parent live', async () => {
      const { cookie, membershipId } = people.at.edit;
      const budgets = await make(cookie, 'Budgets', world.finance);

      expect(
        await harness.sql('select 1 from folder_people where folder_id = $1', [budgets]),
      ).toEqual([]);
      await nameAt(harness, world.finance, membershipId, 'upload');
      const listed = await callApi(harness.url, cookie, 'GET', '/api/v1/folders');
      const { items } = JSON.parse(listed.text) as { items: { id: string; level: string }[] };

      expect(items.find((folder) => folder.id === budgets)?.level).toBe('upload');
    });

    it('answers with the level it gets from its parent', async () => {
      const answer = await callApi(
        harness.url,
        people.at.manage.cookie,
        'POST',
        '/api/v1/folders',
        {
          name: 'Budgets',
          parentId: world.finance,
        },
      );

      expect(JSON.parse(answer.text)).toMatchObject({ name: 'Budgets', level: 'manage' });
    });
  });

  describe('a moved folder', () => {
    it('keeps its own entries and those of the folders inside it, which are not checked', async () => {
      const mover = people.at.delete;
      // Below Delete on Reports, inside the moved folder: not looked at.
      await nameAt(harness, world.reports, mover.membershipId, 'view');
      const before = await entries();
      const moved = await patch(mover.cookie, world.finance, { parentId: world.archive });

      expect(moved.status).toBe(200);
      expect(moved.body).toMatchObject({ parentId: world.archive, level: 'delete' });
      expect(await entries()).toEqual(before);
    });

    it('drops the level it got from its old parent', async () => {
      const moved = await patch(people.at.manage.cookie, world.reports, { parentId: null });

      expect(moved.status).toBe(200);
      // Manage access came from Finance; at the top the Default level, Delete, applies.
      expect(moved.body).toMatchObject({ parentId: null, level: 'delete' });
    });

    it('needs Edit in the folder it sits in when it is also renamed', async () => {
      // Delete on Reports and Edit in Archive, but only Upload in Finance, where Reports sits.
      const mover = people.at.upload;
      await nameAt(harness, world.reports, mover.membershipId, 'delete');
      const moved = await patch(mover.cookie, world.reports, {
        name: 'Old reports',
        parentId: world.archive,
      });

      expect(moved.status).toBe(403);
      expect(moved.body).toMatchObject(levelTooLow);
      expect((await patch(mover.cookie, world.reports, { parentId: world.archive })).status).toBe(
        200,
      );
    });

    it('answers a new parent the organization lacks as missing before looking at the level', async () => {
      const moved = await patch(people.at.view.cookie, world.finance, {
        parentId: '00000000-0000-4000-8000-000000000000',
      });

      expect([moved.status, moved.body.code]).toEqual([404, 'folder_not_found']);
    });
  });

  describe('deleting a folder', () => {
    it('is refused when a folder inside is below Delete for the person, trashing nothing', async () => {
      await nameAt(harness, world.reports, admins.delete.membershipId, 'edit');
      const before = await snapshot();
      const answer = await callApi(
        harness.url,
        admins.delete.cookie,
        'DELETE',
        `/api/v1/folders/${world.finance}`,
      );

      expect(answer.status).toBe(403);
      expect(JSON.parse(answer.text)).toMatchObject(levelTooLow);
      expect(await snapshot()).toEqual(before);
    });

    it('goes through with Delete on the folder and every folder inside it', async () => {
      const answer = await callApi(
        harness.url,
        admins.delete.cookie,
        'DELETE',
        `/api/v1/folders/${world.finance}`,
      );

      expect(answer.status).toBe(204);
    });

    it('stays with the Owner and Admins: a Member with Manage access is not allowed', async () => {
      const answer = await callApi(
        harness.url,
        people.at.manage.cookie,
        'DELETE',
        `/api/v1/folders/${world.finance}`,
      );

      expect(answer.status).toBe(403);
      expect(JSON.parse(answer.text)).toMatchObject({ code: 'not_allowed' });
    });
  });
});
