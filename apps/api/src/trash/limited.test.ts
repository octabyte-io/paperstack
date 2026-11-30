import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments } from '../testing/documents.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

interface TrashPage {
  items: { id: string; leftToOwnerAndAdmins: boolean }[];
  nextCursor: string | null;
}

// "HR" is limited to Sara, and "HR/Payroll" follows it. "Sales" is open, holding "Sales/Deals"
// limited to Sara. Ali, a Member, is outside both limited folders; Ada is an Admin.
describe("the trash keeps a limited folder's documents hidden", () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let cookies: Record<'admin' | 'sara' | 'ali', string>;
  let saraId: string;
  let folder: Record<'hr' | 'payroll' | 'sales' | 'deals', string>;
  let documentIn: Record<'top' | 'hr' | 'payroll' | 'sales' | 'deals', string>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const person = async (role: 'admin' | 'member', name: string, email: string) =>
      addPerson(harness.databaseUrl, harness.owner.organizationId, role, { name, email });
    const admin = await person('admin', 'Ada Admin', 'ada@example.com');
    const sara = await person('member', 'Sara Khan', 'sara@example.com');
    const ali = await person('member', 'Ali Raza', 'ali@example.com');
    saraId = sara.userId;
    cookies = {
      admin: await signIn(harness.url, admin),
      sara: await signIn(harness.url, sara),
      ali: await signIn(harness.url, ali),
    };
  });

  beforeEach(async () => {
    await harness.reset();
    const hr = await made('HR', null);
    const sales = await made('Sales', null);
    folder = { hr, payroll: await made('Payroll', hr), sales, deals: await made('Deals', sales) };
    documentIn = {
      top: await documentAt(null),
      hr: await documentAt(folder.hr),
      payroll: await documentAt(folder.payroll),
      sales: await documentAt(folder.sales),
      deals: await documentAt(folder.deals),
    };
    await limitFolder(harness.url, harness.cookie, folder.hr, [saraId]);
    await limitFolder(harness.url, harness.cookie, folder.deals, [saraId]);
  });

  afterAll(async () => {
    await harness.stop();
  });

  const call = (cookie: string, method: string, path: string, body?: unknown) =>
    callApi(harness.url, cookie, method, path, body);

  /** Makes a folder as the owner and answers its id. */
  async function made(name: string, parentId: string | null): Promise<string> {
    const answer = await call(harness.cookie, 'POST', '/api/v1/folders', { name, parentId });
    expect(answer.status).toBe(201);
    return (JSON.parse(answer.text) as { id: string }).id;
  }

  /** Adds one of the owner's documents straight into `folderId` (the top when `null`). */
  async function documentAt(folderId: string | null): Promise<string> {
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await harness.sql('update documents set folder_id = $1 where id = $2', [folderId, id]);
    return id;
  }

  /** Moves document `id` to the trash as `cookie`, which must succeed. */
  async function trash(id: string, cookie = harness.cookie): Promise<void> {
    expect((await call(cookie, 'DELETE', `/api/v1/documents/${id}`)).status).toBe(204);
  }

  /** Every page of the trash as `cookie` sees it, `limit` at a time. */
  async function trashOf(cookie: string, limit = 50): Promise<TrashPage['items']> {
    const items: TrashPage['items'] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const answer = await call(cookie, 'GET', `/api/v1/trash?limit=${String(limit)}${after}`);
      expect(answer.status).toBe(200);
      const page = JSON.parse(answer.text) as TrashPage;
      if (page.nextCursor !== null) expect(page.items).toHaveLength(limit);
      items.push(...page.items);
      cursor = page.nextCursor;
    }
    return items;
  }

  const idsIn = async (cookie: string, limit?: number) =>
    (await trashOf(cookie, limit)).map((item) => item.id).sort();

  const sorted = (...ids: string[]) => [...ids].sort();

  /** Where document `id` sits now, as the owner reads it (`null` at the top). */
  async function folderOf(id: string): Promise<string | null> {
    const answer = await call(harness.cookie, 'GET', `/api/v1/documents/${id}`);
    expect(answer.status).toBe(200);
    return (JSON.parse(answer.text) as { folder: { id: string } | null }).folder?.id ?? null;
  }

  const deleteFolder = async (id: string) => {
    expect((await call(harness.cookie, 'DELETE', `/api/v1/folders/${id}`)).status).toBe(204);
  };

  describe('the trash list', () => {
    beforeEach(async () => {
      for (const id of Object.values(documentIn)) await trash(id);
    });

    it("shows Ali no document whose folder he can't see, every page still full", async () => {
      expect(await idsIn(cookies.ali, 1)).toEqual(sorted(documentIn.top, documentIn.sales));
    });

    it('shows Sara, the Admins and the Owner everything', async () => {
      const everything = sorted(...Object.values(documentIn));
      expect(await idsIn(cookies.sara)).toEqual(everything);
      expect(await idsIn(cookies.admin)).toEqual(everything);
      expect(await idsIn(harness.cookie)).toEqual(everything);
    });

    it('follows the folder as it is now: opening HR shows its documents to Ali', async () => {
      const opened = await call(
        harness.cookie,
        'PUT',
        `/api/v1/folders/${folder.hr}/access/limited`,
        {
          limited: false,
        },
      );
      expect(opened.status).toBe(200);
      expect(await idsIn(cookies.ali)).toEqual(
        sorted(documentIn.top, documentIn.sales, documentIn.hr, documentIn.payroll),
      );
    });
  });

  describe('as Ali, a hidden document', () => {
    it('answers trashing it with the same 404 as a missing one, staying in use', async () => {
      const missing = await call(cookies.ali, 'DELETE', `/api/v1/documents/${unknownId}`);
      const hidden = await call(cookies.ali, 'DELETE', `/api/v1/documents/${documentIn.hr}`);
      expect(missing.status).toBe(404);
      expect(hidden).toEqual(missing);
      expect(await idsIn(harness.cookie)).toEqual([]);
    });

    it('answers restoring it with the same 404 as a missing one, staying in the trash', async () => {
      await trash(documentIn.hr);
      const missing = await call(cookies.ali, 'POST', `/api/v1/trash/${unknownId}/restore`);
      const hidden = await call(cookies.ali, 'POST', `/api/v1/trash/${documentIn.hr}/restore`);
      expect(missing.status).toBe(404);
      expect(hidden).toEqual(missing);
      expect(await idsIn(harness.cookie)).toEqual([documentIn.hr]);
    });
  });

  describe('deleting a limited folder', () => {
    it('leaves its documents to the Owner and Admins, those trashed before included', async () => {
      await trash(documentIn.payroll, cookies.sara);
      await deleteFolder(folder.hr);

      const shown = await trashOf(cookies.admin);
      expect(shown.map((item) => [item.id, item.leftToOwnerAndAdmins]).sort()).toEqual(
        [
          [documentIn.hr, true],
          [documentIn.payroll, true],
        ].sort(),
      );
      expect(await idsIn(harness.cookie)).toEqual(sorted(documentIn.hr, documentIn.payroll));
      expect(await idsIn(cookies.sara)).toEqual([]);
      expect(await idsIn(cookies.ali)).toEqual([]);
    });

    it('leaves to them only what sat in a limited folder: an open folder deleted with a limited one inside', async () => {
      await deleteFolder(folder.sales);

      const shown = await trashOf(harness.cookie);
      expect(shown.map((item) => [item.id, item.leftToOwnerAndAdmins]).sort()).toEqual(
        [
          [documentIn.sales, false],
          [documentIn.deals, true],
        ].sort(),
      );
      expect(await idsIn(cookies.ali)).toEqual([documentIn.sales]);
      expect(await idsIn(cookies.sara)).toEqual([documentIn.sales]);
    });

    it('refuses Ali and Sara restoring a document left to the Owner and Admins, with the same 404 as a missing one', async () => {
      await deleteFolder(folder.hr);
      const missing = await call(cookies.sara, 'POST', `/api/v1/trash/${unknownId}/restore`);
      for (const cookie of [cookies.sara, cookies.ali]) {
        expect(await call(cookie, 'POST', `/api/v1/trash/${documentIn.hr}/restore`)).toEqual(
          missing,
        );
      }
      expect(await idsIn(harness.cookie)).toEqual(sorted(documentIn.hr, documentIn.payroll));
    });

    it('restores such a document to the top, open to everyone, and no longer left to them', async () => {
      await deleteFolder(folder.hr);
      const restored = await call(cookies.admin, 'POST', `/api/v1/trash/${documentIn.hr}/restore`);
      expect(restored.status).toBe(204);

      expect(await folderOf(documentIn.hr)).toBeNull();
      expect((await call(cookies.ali, 'GET', `/api/v1/documents/${documentIn.hr}`)).status).toBe(
        200,
      );
      await trash(documentIn.hr, cookies.ali);
      expect(await trashOf(cookies.ali)).toEqual([
        expect.objectContaining({ id: documentIn.hr, leftToOwnerAndAdmins: false }),
      ]);
    });
  });

  describe('restoring a document whose folder still exists', () => {
    it("puts it back there with that folder's access", async () => {
      await trash(documentIn.hr, cookies.sara);
      const restored = await call(cookies.sara, 'POST', `/api/v1/trash/${documentIn.hr}/restore`);
      expect(restored.status).toBe(204);

      expect(await folderOf(documentIn.hr)).toBe(folder.hr);
      expect((await call(cookies.ali, 'GET', `/api/v1/documents/${documentIn.hr}`)).status).toBe(
        404,
      );
      expect((await call(cookies.sara, 'GET', `/api/v1/documents/${documentIn.hr}`)).status).toBe(
        200,
      );
    });
  });
});
