import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DefaultLevel } from '../database/schema/index.js';
import {
  addLevelPeople,
  buildFinanceWorld,
  type FinanceWorld,
  type LevelPeople,
  nameAt,
} from '../testing/finance-world.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { worldState } from '../testing/hidden-world.js';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';

const levelTooLow = {
  status: 403,
  code: 'level_too_low',
  detail: "Your level in this folder doesn't allow this.",
};

// "Finance" is open and names a Member at each level, holding "Invoice" and the trashed "Old
// invoice"; "Receipt" sits at the top. The Default level is Delete unless a test lowers it.
describe('document changes and levels', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: LevelPeople;
  let world: FinanceWorld;

  beforeAll(async () => {
    harness = await startUploadHarness();
    people = await addLevelPeople(harness);
  });

  beforeEach(async () => {
    world = await buildFinanceWorld(harness, people);
  });

  afterEach(async () => {
    await setDefaultLevel('delete');
  });

  afterAll(async () => {
    await harness.stop();
  });

  async function setDefaultLevel(level: DefaultLevel): Promise<void> {
    await harness.sql('update organizations set default_level = $1 where id = $2', [
      level,
      harness.owner.organizationId,
    ]);
  }

  /** Calls `path` as `cookie`, answering the status and the body read as JSON. */
  async function call(cookie: string, method: string, path: string, body?: unknown) {
    const answer = await callApi(harness.url, cookie, method, path, body);
    return { status: answer.status, body: (answer.text ? JSON.parse(answer.text) : {}) as object };
  }

  /** Uploads a small file as `cookie`, into `query`'s folder or at the top. */
  async function upload(cookie: string, query = '') {
    const { body, contentType } = multipart([filePart('Bill.txt', 'Paid', 'text/plain')]);
    return harness.post(body, { cookie, 'content-type': contentType }, query);
  }

  /** Makes a folder at the top as the Owner and answers its id. */
  async function makeFolder(name: string): Promise<string> {
    const made = await call(harness.cookie, 'POST', '/api/v1/folders', { name, parentId: null });
    return (made.body as { id: string }).id;
  }

  const titleOf = async (id: string) =>
    ((await call(harness.cookie, 'GET', `/api/v1/documents/${id}`)).body as { title: string })
      .title;

  describe('uploading', () => {
    it('refuses a Viewer named "Can manage access" by role, in the folder and at the top', async () => {
      await nameAt(harness, world.finance, people.vic.membershipId, 'manage');

      const inFinance = await upload(people.vic.cookie, `?folder=${world.finance}`);
      const atTop = await upload(people.vic.cookie);

      expect([inFinance.status, inFinance.body.code]).toEqual([403, 'not_allowed']);
      expect([atTop.status, atTop.body.code]).toEqual([403, 'not_allowed']);
    });

    it('needs Upload at the top, the Default level, storing nothing when refused', async () => {
      await setDefaultLevel('download');
      const before = await worldState(harness);

      const refused = await upload(people.ali.cookie);

      expect(refused.body).toMatchObject(levelTooLow);
      expect(await worldState(harness)).toEqual(before);
      await setDefaultLevel('upload');
      expect((await upload(people.ali.cookie)).status).toBe(201);
    });
  });

  describe('moving a document', () => {
    it('needs Delete where it was and Upload where it lands', async () => {
      const archive = await makeFolder('Archive');
      await nameAt(harness, archive, people.at.upload.membershipId, 'manage');
      await nameAt(harness, archive, people.at.delete.membershipId, 'download');
      const move = (cookie: string) =>
        call(cookie, 'PATCH', `/api/v1/documents/${world.invoice}`, { folderId: archive });

      expect((await move(people.at.upload.cookie)).body).toMatchObject(levelTooLow);
      expect((await move(people.at.delete.cookie)).body).toMatchObject(levelTooLow);
      await nameAt(harness, archive, people.at.delete.membershipId, 'upload');
      expect((await move(people.at.delete.cookie)).status).toBe(200);
    });

    it('needs Upload at the top, the Default level, to move it there', async () => {
      await setDefaultLevel('download');
      const move = () =>
        call(people.at.delete.cookie, 'PATCH', `/api/v1/documents/${world.invoice}`, {
          folderId: null,
        });

      expect((await move()).body).toMatchObject(levelTooLow);
      await setDefaultLevel('upload');
      expect((await move()).status).toBe(200);
    });

    it('checks no level when the folder sent is the one it already sits in', async () => {
      await setDefaultLevel('view');
      const stay = (id: string, folderId: string | null) =>
        call(people.at.view.cookie, 'PATCH', `/api/v1/documents/${id}`, { folderId });

      expect((await stay(world.invoice, world.finance)).status).toBe(200);
      expect((await stay(world.receipt, null)).status).toBe(200);
    });

    it('refuses an edit sent with a move the level refuses, changing nothing', async () => {
      const archive = await makeFolder('Archive');
      await nameAt(harness, archive, people.at.delete.membershipId, 'download');
      const before = await worldState(harness);

      const both = await call(
        people.at.delete.cookie,
        'PATCH',
        `/api/v1/documents/${world.invoice}`,
        { title: 'Paid invoice', folderId: archive },
      );

      expect(both.body).toMatchObject(levelTooLow);
      expect(await worldState(harness)).toEqual(before);
      expect(await titleOf(world.invoice)).toBe('Invoice');
    });
  });

  describe('tagging many documents at once', () => {
    it('tags nothing when one document is below Edit', async () => {
      const late = await call(harness.cookie, 'POST', '/api/v1/tags', { name: 'Late' });
      const tagIds = async () =>
        harness.sql('select document_id from document_tags where tag_id = $1', [
          (late.body as { id: string }).id,
        ]);
      const tag = (cookie: string) =>
        call(cookie, 'POST', '/api/v1/documents/tags', {
          documentIds: [world.receipt, world.invoice],
          add: [(late.body as { id: string }).id],
        });

      expect((await tag(people.at.upload.cookie)).body).toMatchObject(levelTooLow);
      expect(await tagIds()).toEqual([]);
      expect((await tag(people.at.edit.cookie)).status).toBe(200);
      expect(await tagIds()).toHaveLength(2);
    });
  });

  describe('the trash', () => {
    const trashOf = async (cookie: string) =>
      ((await call(cookie, 'GET', '/api/v1/trash')).body as { items: { title: string }[] }).items
        .map((item) => item.title)
        .sort();

    it('lists only documents whose folder gives Delete', async () => {
      await call(harness.cookie, 'DELETE', `/api/v1/documents/${world.receipt}`);

      expect(await trashOf(people.at.edit.cookie)).toEqual(['Receipt']);
      expect(await trashOf(people.at.delete.cookie)).toEqual(['Old invoice', 'Receipt']);
      await setDefaultLevel('edit');
      expect(await trashOf(people.ali.cookie)).toEqual([]);
      expect(await trashOf(people.at.delete.cookie)).toEqual(['Old invoice']);
      expect(await trashOf(harness.cookie)).toEqual(['Old invoice', 'Receipt']);
    });

    it("lists a deleted folder's documents left to the Owner and Admins only to them, not to Delete at the top", async () => {
      const board = await makeFolder('Board');
      await limitFolder(harness.url, harness.cookie, board, []);
      const minutes = await harness.upload(
        [filePart('Minutes.txt', 'Notes', 'text/plain')],
        `?folder=${board}`,
      );
      await call(harness.cookie, 'DELETE', `/api/v1/folders/${board}`);

      expect(await trashOf(people.at.delete.cookie)).toEqual(['Old invoice']);
      expect(await trashOf(people.ali.cookie)).toEqual(['Old invoice']);
      expect(await trashOf(harness.cookie)).toEqual(['Minutes', 'Old invoice']);
      const restore = await call(
        people.ali.cookie,
        'POST',
        `/api/v1/trash/${String(minutes.body.id)}/restore`,
      );
      expect([restore.status, restore.body]).toMatchObject([404, { code: 'document_not_found' }]);
    });
  });
});
