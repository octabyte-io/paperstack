import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { fileInto } from '../testing/hidden-hr.js';
import { filePart, multipart, startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

// "HR" is limited to Sara; "HR/Payroll" follows it. Ali, a Member, is outside.
describe('a limited folder, as people outside it and on it see it', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let cookies: Record<'admin' | 'sara' | 'ali', string>;
  let sara: Awaited<ReturnType<typeof addPerson>>;
  let hr: string;
  let payroll: string;
  let sales: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const person = async (role: 'admin' | 'member', name: string, email: string) =>
      addPerson(harness.databaseUrl, harness.owner.organizationId, role, { name, email });
    const admin = await person('admin', 'Ada Admin', 'ada@example.com');
    sara = await person('member', 'Sara Khan', 'sara@example.com');
    const ali = await person('member', 'Ali Raza', 'ali@example.com');
    cookies = {
      admin: await signIn(harness.url, admin),
      sara: await signIn(harness.url, sara),
      ali: await signIn(harness.url, ali),
    };
  });

  beforeEach(async () => {
    await harness.reset();
    hr = await make('HR');
    payroll = await make('Payroll', hr);
    sales = await make('Sales');
    await limitFolder(harness.url, harness.cookie, hr, [sara.userId]);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Makes a folder as `cookie` (the owner unless given), answering the raw answer. */
  const create = (name: string, parentId: string | null = null, cookie = harness.cookie) =>
    callApi(harness.url, cookie, 'POST', '/api/v1/folders', { name, parentId });

  /** Makes a folder as the owner, which must succeed, and answers its id. */
  async function make(name: string, parentId: string | null = null): Promise<string> {
    const answer = await create(name, parentId);
    expect(answer.status).toBe(201);
    return (JSON.parse(answer.text) as { id: string }).id;
  }

  /** The folder list as `cookie` sees it, as name and limited flag, A to Z. */
  async function listed(cookie: string) {
    const answer = await callApi(harness.url, cookie, 'GET', '/api/v1/folders');
    expect(answer.status).toBe(200);
    const { items } = JSON.parse(answer.text) as {
      items: { id: string; name: string; limited: boolean }[];
    };
    return items.map(({ name, limited }) => ({ name, limited }));
  }

  it('leaves the limited folder and every folder in it out of the folder list for Ali', async () => {
    expect(await listed(cookies.ali)).toEqual([{ name: 'Sales', limited: false }]);
  });

  it('lists it for Sara, on its list, and for the Owner and Admins, marked limited', async () => {
    const all = [
      { name: 'HR', limited: true },
      { name: 'Payroll', limited: false },
      { name: 'Sales', limited: false },
    ];

    expect(await listed(cookies.sara)).toEqual(all);
    expect(await listed(cookies.admin)).toEqual(all);
    expect(await listed(harness.cookie)).toEqual(all);
  });

  it('lists it for Ali again once it is opened', async () => {
    await callApi(harness.url, harness.cookie, 'PUT', `/api/v1/folders/${hr}/access/limited`, {
      limited: false,
    });

    expect(await listed(cookies.ali)).toHaveLength(3);
  });

  /** Each address naming a folder, as Ali calls it for folder `id`. */
  const addresses: [string, (id: string) => Promise<{ status: number; text: string }>][] = [
    ['reading its access', (id) => callApi(harness.url, cookies.ali, 'GET', access(id))],
    [
      'listing its documents',
      (id) => callApi(harness.url, cookies.ali, 'GET', `/api/v1/documents?folder=${id}`),
    ],
    [
      'renaming it',
      (id) => callApi(harness.url, cookies.ali, 'PATCH', `/api/v1/folders/${id}`, { name: 'X' }),
    ],
    [
      'moving a folder into it',
      (id) =>
        callApi(harness.url, cookies.ali, 'PATCH', `/api/v1/folders/${sales}`, { parentId: id }),
    ],
    ['making a folder in it', (id) => create('Inside', id, cookies.ali)],
    [
      'uploading into it',
      async (id) => {
        const { body, contentType } = multipart([filePart('a.txt', 'hello', 'text/plain')]);
        const answer = await harness.post(
          body,
          { 'content-type': contentType, cookie: cookies.ali },
          `?folder=${id}`,
        );
        return { status: answer.status, text: JSON.stringify(answer.body) };
      },
    ],
  ];

  function access(id: string): string {
    return `/api/v1/folders/${id}/access`;
  }

  it.each(addresses)(
    'answers Ali %s byte for byte as for a folder that never existed',
    async (_, call) => {
      const missing = await call(unknownId);

      expect(missing.status).toBe(404);
      expect(await call(hr)).toEqual(missing);
      expect(await call(payroll)).toEqual(missing);
    },
  );

  it('changes nothing when Ali tries to rename, move into or make a folder in a hidden folder', async () => {
    for (const [, call] of addresses) await call(payroll);

    expect(await listed(harness.cookie)).toEqual([
      { name: 'HR', limited: true },
      { name: 'Payroll', limited: false },
      { name: 'Sales', limited: false },
    ]);
  });

  it('lets Sara, on its list, work in it', async () => {
    expect((await create('2026', payroll, cookies.sara)).status).toBe(201);
    expect(
      (await callApi(harness.url, cookies.sara, 'GET', `/api/v1/documents?folder=${payroll}`))
        .status,
    ).toBe(200);
  });

  describe('document counts', () => {
    beforeEach(async () => {
      // The first stays at the top.
      const [, inSales, inHr, inPayroll, trashed] = await addDocuments(
        harness.databaseUrl,
        harness.owner,
        5,
      );
      await fileInto(harness.databaseUrl, sales, [String(inSales), String(trashed)]);
      await fileInto(harness.databaseUrl, hr, [String(inHr)]);
      await fileInto(harness.databaseUrl, payroll, [String(inPayroll)]);
      await putInTrash(
        harness.databaseUrl,
        [String(trashed)],
        harness.owner,
        '2026-10-01T09:00:00Z',
      );
    });

    /** The folder list as `cookie` sees it: each folder's name and count, and the top's count. */
    async function counts(cookie: string) {
      const answer = await callApi(harness.url, cookie, 'GET', '/api/v1/folders');
      const { items, topDocumentCount } = JSON.parse(answer.text) as {
        items: { name: string; documentCount: number }[];
        topDocumentCount: number;
      };
      return {
        folders: items.map(({ name, documentCount }) => [name, documentCount]),
        topDocumentCount,
      };
    }

    it('counts for Ali only the folders and documents he can see', async () => {
      expect(await counts(cookies.ali)).toEqual({ folders: [['Sales', 1]], topDocumentCount: 1 });
    });

    it.each([['sara'], ['admin'], ['owner']] as const)(
      'counts every document in use for %s',
      async (who) => {
        expect(await counts(who === 'owner' ? harness.cookie : cookies[who])).toEqual({
          folders: [
            ['HR', 1],
            ['Payroll', 1],
            ['Sales', 1],
          ],
          topDocumentCount: 1,
        });
      },
    );
  });

  describe('names', () => {
    it('lets Ali make his own top-level folder with the name of a hidden one, and an Admin then sees both', async () => {
      const board = await make('Board');
      await limitFolder(harness.url, harness.cookie, board, []);

      const made = await create('board', null, cookies.ali);

      expect(made.status).toBe(201);
      const seen = await listed(cookies.admin);
      expect(seen.slice(0, 2)).toEqual(
        expect.arrayContaining([
          { name: 'board', limited: false },
          { name: 'Board', limited: true },
        ]),
      );
      expect(seen.slice(2).map(({ name }) => name)).toEqual(['HR', 'Payroll', 'Sales']);
    });

    it('lets Ali rename a folder to the name of a hidden one in the same place', async () => {
      const renamed = await callApi(harness.url, cookies.ali, 'PATCH', `/api/v1/folders/${sales}`, {
        name: 'HR',
      });

      expect(JSON.parse(renamed.text)).toMatchObject({ name: 'HR', limited: false });
    });

    it('still refuses a name clashing with a folder the person can see, hidden or not to others', async () => {
      expect(JSON.parse((await create('hr', null, cookies.sara)).text)).toMatchObject({
        status: 409,
        code: 'folder_name_taken',
      });
      expect((await create('HR', null, cookies.admin)).status).toBe(409);
      expect((await create('sales', null, cookies.ali)).status).toBe(409);
    });

    it('makes one of two same-named folders Ali sends at once beside a hidden one, refusing the other', async () => {
      await limitFolder(harness.url, harness.cookie, await make('Payroll'), []);
      for (let round = 0; round < 3; round += 1) {
        await harness.sql(
          `delete from folders where name ilike 'payroll' and parent_id is null and not limited`,
        );

        const answers = await Promise.all([
          create('Payroll', null, cookies.ali),
          create('payroll', null, cookies.ali),
        ]);

        expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
      }
    });
  });
});
