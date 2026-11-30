import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addLevelPeople,
  buildFinanceWorld,
  type FinanceWorld,
  type LevelPeople,
  nameAt,
} from '../testing/finance-world.js';
import { callApi } from '../testing/folder-access.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

const levelTooLow = {
  code: 'level_too_low',
  detail: "Your level in this folder doesn't allow this.",
};

// "Finance" is open and names a Member at each level; the Default level is Delete.
describe('levels in folders', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let people: LevelPeople;
  let world: FinanceWorld;

  beforeAll(async () => {
    harness = await startUploadHarness();
    people = await addLevelPeople(harness);
    world = await buildFinanceWorld(harness, people);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** `path`'s answer as `cookie`: its status and its body read as JSON (`{}` when empty or a file). */
  async function read(cookie: string, path: string) {
    const answer = await callApi(harness.url, cookie, 'GET', path);
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(answer.text) as Record<string, unknown>;
    } catch {
      // A file, not JSON.
    }
    return { status: answer.status, body };
  }

  /** Each folder's `level` and `/me`'s `topLevel`, as `cookie` is sent them. */
  async function levelsOf(cookie: string) {
    const folders = await read(cookie, '/api/v1/folders');
    const me = await read(cookie, '/api/v1/me');
    return {
      folders: (folders.body.items as { name: string; level: string }[]).map(({ name, level }) => [
        name,
        level,
      ]),
      top: me.body.topLevel,
    };
  }

  describe('a Member named "Can view" on Finance', () => {
    it('previews the current version and an older one', async () => {
      const cookie = people.at.view.cookie;

      expect((await read(cookie, `/api/v1/documents/${world.invoice}/preview`)).status).toBe(200);
      expect(
        (await read(cookie, `/api/v1/documents/${world.invoice}/versions/1/preview`)).status,
      ).toBe(200);
    });

    it("can't download the current version nor an older one", async () => {
      const cookie = people.at.view.cookie;
      const current = await read(cookie, `/api/v1/documents/${world.invoice}/download`);
      const older = await read(cookie, `/api/v1/documents/${world.invoice}/versions/1/download`);

      expect([current.status, older.status]).toEqual([403, 403]);
      expect(current.body).toMatchObject(levelTooLow);
      expect(older.body).toMatchObject(levelTooLow);
    });
  });

  it('lets a Member named "Can download" download the current version and an older one', async () => {
    const cookie = people.at.download.cookie;

    expect((await read(cookie, `/api/v1/documents/${world.invoice}/download`)).status).toBe(200);
    expect(
      (await read(cookie, `/api/v1/documents/${world.invoice}/versions/1/download`)).status,
    ).toBe(200);
  });

  describe('the order of refusals', () => {
    it('answers a folder hidden from someone named "Can view" above as missing, never level_too_low', async () => {
      const inner = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
        name: 'Payroll',
        parentId: world.finance,
      });
      const payroll = (JSON.parse(inner.text) as { id: string }).id;
      const uploaded = await harness.upload(
        [filePart('Payslip.txt', 'pay', 'text/plain')],
        `?folder=${payroll}`,
      );
      await callApi(
        harness.url,
        harness.cookie,
        'PUT',
        `/api/v1/folders/${payroll}/access/limited`,
        {
          limited: true,
        },
      );
      const cookie = people.at.view.cookie;

      const hidden = await read(cookie, `/api/v1/documents/${String(uploaded.body.id)}/download`);

      expect(hidden.status).toBe(404);
      expect(hidden.body).toMatchObject({ code: 'document_not_found' });
      await harness.sql('delete from document_versions where document_id = $1', [uploaded.body.id]);
      await harness.sql('delete from documents where id = $1', [uploaded.body.id]);
      await harness.sql('delete from folders where id = $1', [payroll]);
    });

    it('refuses by role before anything else: a Viewer uploading into a folder hidden from them', async () => {
      await harness.sql('update folders set limited = true where id = $1', [world.finance]);
      const answer = await callApi(
        harness.url,
        people.vic.cookie,
        'POST',
        `/api/v1/documents?folder=${world.finance}`,
      );
      await harness.sql('update folders set limited = false where id = $1', [world.finance]);

      expect(answer.status).toBe(403);
      expect(JSON.parse(answer.text)).toMatchObject({ code: 'not_allowed' });
    });
  });

  describe('every answer carries the level', () => {
    it('on each folder and on /me as the top level', async () => {
      expect(await levelsOf(people.at.view.cookie)).toEqual({
        folders: [['Finance', 'view']],
        top: 'delete',
      });
      expect(await levelsOf(people.at.manage.cookie)).toEqual({
        folders: [['Finance', 'manage']],
        top: 'delete',
      });
      expect(await levelsOf(people.ali.cookie)).toEqual({
        folders: [['Finance', 'delete']],
        top: 'delete',
      });
      expect(await levelsOf(people.vic.cookie)).toEqual({
        folders: [['Finance', 'download']],
        top: 'download',
      });
      expect(await levelsOf(harness.cookie)).toEqual({
        folders: [['Finance', 'manage']],
        top: 'manage',
      });
    });

    it('on each document of the list, the details and search results', async () => {
      const top = await harness.upload([filePart('Invoice at the top.txt', 'hi', 'text/plain')]);
      const cookie = people.at.edit.cookie;
      const levels = (body: Record<string, unknown>) =>
        (body.items as { title: string; level: string }[])
          .map(({ title, level }) => [title, level])
          .sort();

      expect(levels((await read(cookie, '/api/v1/documents')).body)).toEqual([
        ['Invoice at the top', 'delete'],
        ['Invoice', 'edit'],
        ['Receipt', 'delete'],
      ]);
      expect(levels((await read(cookie, '/api/v1/search?q=invoice')).body)).toEqual([
        ['Invoice at the top', 'delete'],
        ['Invoice', 'edit'],
      ]);
      expect((await read(cookie, `/api/v1/documents/${world.invoice}`)).body).toMatchObject({
        level: 'edit',
      });
      await harness.sql('delete from document_versions where document_id = $1', [top.body.id]);
      await harness.sql('delete from documents where id = $1', [top.body.id]);
    });

    it('on a new folder, following the folder it sits in', async () => {
      await nameAt(harness, world.finance, people.at.edit.membershipId, 'manage');
      const made = await callApi(harness.url, people.at.edit.cookie, 'POST', '/api/v1/folders', {
        name: 'Receipts',
        parentId: world.finance,
      });
      await nameAt(harness, world.finance, people.at.edit.membershipId, 'edit');

      expect(made.status).toBe(201);
      expect(JSON.parse(made.text)).toMatchObject({ name: 'Receipts', level: 'manage' });
      await harness.sql(`delete from folders where name = 'Receipts'`);
    });
  });

  describe('a changed Default level', () => {
    it('shows at once for people Finance does not name, and leaves the named ones as they are', async () => {
      const changed = await callApi(harness.url, harness.cookie, 'PATCH', '/api/v1/organization', {
        defaultLevel: 'upload',
      });
      const seen = {
        ali: await levelsOf(people.ali.cookie),
        vic: await levelsOf(people.vic.cookie),
        named: await levelsOf(people.at.view.cookie),
        owner: await levelsOf(harness.cookie),
      };
      await harness.sql(`update organizations set default_level = 'delete'`);

      expect(changed.status).toBe(200);
      expect(seen).toEqual({
        ali: { folders: [['Finance', 'upload']], top: 'upload' },
        vic: { folders: [['Finance', 'download']], top: 'download' },
        named: { folders: [['Finance', 'view']], top: 'upload' },
        owner: { folders: [['Finance', 'manage']], top: 'manage' },
      });
    });
  });
});
