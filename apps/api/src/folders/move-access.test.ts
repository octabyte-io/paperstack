import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments } from '../testing/documents.js';
import { callApi, limitFolder } from '../testing/folder-access.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const unknownId = '01900000-0000-7000-8000-000000000000';

const widening = {
  status: 403,
  code: 'more_people_would_see',
  detail: 'Only an Owner or Admin can move this, because more people would see it.',
};

// "HR" is limited to Sara and Tom, with "HR/Contracts" following it. "Board" is limited to Sara
// and Ali; "Sales" is open. Sara, Tom and Ali are Members.
describe('moves take the access of where they land', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let cookies: Record<'admin' | 'sara' | 'tom' | 'ali', string>;
  let people: Record<'sara' | 'tom' | 'ali', Awaited<ReturnType<typeof addPerson>>>;
  let hr: string;
  let contracts: string;
  let board: string;
  let sales: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const person = async (role: 'admin' | 'member', name: string, email: string) =>
      addPerson(harness.databaseUrl, harness.owner.organizationId, role, { name, email });
    const admin = await person('admin', 'Ada Admin', 'ada@example.com');
    people = {
      sara: await person('member', 'Sara Khan', 'sara@example.com'),
      tom: await person('member', 'Tom Berg', 'tom@example.com'),
      ali: await person('member', 'Ali Raza', 'ali@example.com'),
    };
    cookies = {
      admin: await signIn(harness.url, admin),
      sara: await signIn(harness.url, people.sara),
      tom: await signIn(harness.url, people.tom),
      ali: await signIn(harness.url, people.ali),
    };
  });

  beforeEach(async () => {
    await harness.reset();
    hr = await make('HR');
    contracts = await make('Contracts', hr);
    board = await make('Board');
    sales = await make('Sales');
    await limitFolder(harness.url, harness.cookie, hr, [people.sara.userId, people.tom.userId]);
    await limitFolder(harness.url, harness.cookie, board, [people.sara.userId, people.ali.userId]);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Makes a folder as the owner and answers its id. */
  async function make(name: string, parentId: string | null = null): Promise<string> {
    const answer = await callApi(harness.url, harness.cookie, 'POST', '/api/v1/folders', {
      name,
      parentId,
    });
    expect(answer.status).toBe(201);
    return (JSON.parse(answer.text) as { id: string }).id;
  }

  /** One of the owner's documents sitting in `folderId` (or at the top), answering its id. */
  async function addOne(folderId: string | null): Promise<string> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await harness.sql(`update documents set folder_id = $1 where id = $2`, [folderId, id]);
    return String(id);
  }

  const moveDocument = (cookie: string, id: string, folderId: string | null) =>
    callApi(harness.url, cookie, 'PATCH', `/api/v1/documents/${id}`, { folderId });

  const moveFolder = (cookie: string, id: string, parentId: string | null) =>
    callApi(harness.url, cookie, 'PATCH', `/api/v1/folders/${id}`, { parentId });

  /** Whether `cookie` finds document `id`. */
  const seesDocument = async (cookie: string, id: string) =>
    (await callApi(harness.url, cookie, 'GET', `/api/v1/documents/${id}`)).status === 200;

  /** The names of the folders `cookie` finds in the folder list. */
  async function folderNames(cookie: string): Promise<string[]> {
    const { items } = JSON.parse(
      (await callApi(harness.url, cookie, 'GET', '/api/v1/folders')).text,
    ) as { items: { name: string }[] };
    return items.map(({ name }) => name);
  }

  /** Folder `id`'s access as the owner reads it: limited or not, and its people's names. */
  async function accessOf(id: string) {
    const access = JSON.parse(
      (await callApi(harness.url, harness.cookie, 'GET', `/api/v1/folders/${id}/access`)).text,
    ) as { limited: boolean; people: { user: { name: string } }[] };
    return { limited: access.limited, people: access.people.map(({ user }) => user.name) };
  }

  /** Where document `id` sits, read straight from the database. */
  async function folderOfDocument(id: string) {
    const [row] = await harness.sql(
      `select folder_id::text as "folderId" from documents where id = $1`,
      [id],
    );
    return row?.folderId ?? null;
  }

  /** Where folder `id` sits, read straight from the database. */
  async function parentOfFolder(id: string) {
    const [row] = await harness.sql(
      `select parent_id::text as "parentId" from folders where id = $1`,
      [id],
    );
    return row?.parentId ?? null;
  }

  describe('a document or a folder with no list of its own', () => {
    it('becomes visible only to HR’s people once a Member files a document into HR', async () => {
      const id = await addOne(sales);

      expect((await moveDocument(cookies.sara, id, hr)).status).toBe(200);

      expect(await seesDocument(cookies.ali, id)).toBe(false);
      expect(await seesDocument(cookies.tom, id)).toBe(true);
      expect(await seesDocument(cookies.sara, id)).toBe(true);
    });

    it('becomes visible only to HR’s people, with what it holds, once a Member moves the folder into HR', async () => {
      const id = await addOne(sales);

      expect((await moveFolder(cookies.sara, sales, hr)).status).toBe(200);

      expect(await folderNames(cookies.ali)).toEqual(['Board']);
      expect(await folderNames(cookies.tom)).toEqual(['Contracts', 'HR', 'Sales']);
      expect(await seesDocument(cookies.ali, id)).toBe(false);
      expect(await seesDocument(cookies.tom, id)).toBe(true);
    });

    it('goes through without a fuss when who sees it doesn’t change', async () => {
      const id = await addOne(hr);

      expect((await moveDocument(cookies.sara, id, contracts)).status).toBe(200);
      expect((await moveDocument(cookies.sara, id, hr)).status).toBe(200);
    });
  });

  describe('a limited folder', () => {
    it('keeps its own list, trimmed to the people of the new parent', async () => {
      expect((await moveFolder(cookies.sara, board, hr)).status).toBe(200);

      expect(await accessOf(board)).toEqual({ limited: true, people: ['Sara Khan'] });
      expect(await folderNames(cookies.ali)).toEqual(['Sales']);
      expect(await folderNames(cookies.tom)).toEqual(['Contracts', 'HR', 'Sales']);
    });

    it('stays limited when moved to the top, even by a Member', async () => {
      const payroll = await make('Payroll', hr);
      await limitFolder(harness.url, harness.cookie, payroll, [people.sara.userId]);

      expect((await moveFolder(cookies.sara, payroll, null)).status).toBe(200);

      expect(await accessOf(payroll)).toEqual({ limited: true, people: ['Sara Khan'] });
      expect(await folderNames(cookies.tom)).toEqual(['Contracts', 'HR', 'Sales']);
      expect(await folderNames(cookies.ali)).toEqual(['Board', 'Sales']);
    });
  });

  describe('a move that would let more people see the item', () => {
    it('is refused for a Member, changing nothing', async () => {
      const id = await addOne(hr);

      const out = await moveDocument(cookies.sara, id, null);
      const across = await moveDocument(cookies.sara, await addOne(board), hr);
      const folderOut = await moveFolder(cookies.sara, contracts, sales);

      for (const answer of [out, across, folderOut]) {
        expect(answer.status).toBe(403);
        expect(JSON.parse(answer.text)).toMatchObject(widening);
      }
      expect(await folderOfDocument(id)).toBe(hr);
      expect(await parentOfFolder(contracts)).toBe(hr);
      expect(await seesDocument(cookies.ali, id)).toBe(false);
    });

    it('goes through for an Admin and the Owner', async () => {
      const id = await addOne(hr);

      expect((await moveDocument(cookies.admin, id, null)).status).toBe(200);
      expect((await moveFolder(harness.cookie, contracts, null)).status).toBe(200);

      expect(await seesDocument(cookies.ali, id)).toBe(true);
      expect(await folderNames(cookies.ali)).toEqual(['Board', 'Contracts', 'Sales']);
    });
  });

  describe('as Ali, outside HR', () => {
    it('answers moving into or out of HR byte for byte as for something missing, changing nothing', async () => {
      const outside = await addOne(sales);
      const inside = await addOne(hr);
      const intoMissing = await moveDocument(cookies.ali, outside, unknownId);
      const missingDocument = await moveDocument(cookies.ali, unknownId, null);
      const folderIntoMissing = await moveFolder(cookies.ali, sales, unknownId);
      const missingFolder = await moveFolder(cookies.ali, unknownId, null);

      expect(await moveDocument(cookies.ali, outside, hr)).toEqual(intoMissing);
      expect(await moveDocument(cookies.ali, inside, null)).toEqual(missingDocument);
      expect(await moveFolder(cookies.ali, sales, hr)).toEqual(folderIntoMissing);
      expect(await moveFolder(cookies.ali, contracts, null)).toEqual(missingFolder);
      expect(intoMissing.status).toBe(404);
      expect(missingDocument.status).toBe(404);
      expect(await folderOfDocument(outside)).toBe(sales);
      expect(await folderOfDocument(inside)).toBe(hr);
      expect(await parentOfFolder(sales)).toBe(null);
      expect(await parentOfFolder(contracts)).toBe(hr);
    });
  });

  describe('under the folder lock', () => {
    /**
     * Holds the organization's folder lock in a transaction of its own that limits Sales to Sara,
     * runs `move` meanwhile, and commits a second later; answers what `move` answered.
     */
    async function whileSalesIsLimited(move: () => Promise<{ status: number }>) {
      const client = new Client({ connectionString: harness.databaseUrl });
      await client.connect();
      try {
        await client.query('begin');
        await client.query(
          `select pg_advisory_xact_lock(hashtextextended('paperstack:folders:' || $1, 0))`,
          [harness.owner.organizationId],
        );
        await client.query(`update folders set limited = true where id = $1`, [sales]);
        await client.query(
          `insert into folder_people (folder_id, membership_id, level) values ($1, $2, 'delete')`,
          [sales, people.sara.membershipId],
        );
        const moving = move();
        await new Promise((resolve) => setTimeout(resolve, 1000));
        await client.query('commit');
        return await moving;
      } finally {
        await client.end();
      }
    }

    it('lets a document move wait for an access change, then finds the folder gone', async () => {
      const id = await addOne(null);

      const answer = await whileSalesIsLimited(() => moveDocument(cookies.ali, id, sales));

      expect(answer.status).toBe(404);
      expect(await folderOfDocument(id)).toBe(null);
    });

    it('lets a Member’s move out of the folder wait for an access change, then refuses widening', async () => {
      const id = await addOne(sales);

      const answer = await whileSalesIsLimited(() => moveDocument(cookies.sara, id, null));

      expect(answer.status).toBe(403);
      expect(await folderOfDocument(id)).toBe(sales);
    });
  });
});
