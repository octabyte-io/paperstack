import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyAuditLog, recordedEntries } from '../testing/audit.js';
import { addOtherOrganization } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('PATCH /api/v1/folders/:id with a parentId (moving a folder)', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Makes a folder as the owner and answers it. */
  async function made(name: string, parentId: string | null = null) {
    const response = await fetch(`${harness.url}/api/v1/folders`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name, parentId }),
    });
    expect(response.status).toBe(201);
    return (await response.json()) as Record<string, unknown> & { id: string; name: string };
  }

  /** Moves folder `id` into `parentId` (the top when `null`) as the owner. */
  async function move(id: string, parentId: string | null, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/folders/${id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ parentId }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Every folder of the organization, as the owner sees the list. */
  async function folders() {
    const response = await fetch(`${harness.url}/api/v1/folders`, {
      headers: { cookie: harness.cookie },
    });
    return ((await response.json()) as { items: Record<string, unknown>[] }).items;
  }

  it('moves a folder, with everything in it, into another folder', async () => {
    const clients = await made('Clients');
    const acme = await made('Acme');
    const contracts = await made('Contracts', acme.id);

    const answer = await move(acme.id, clients.id);

    expect(answer).toEqual({
      status: 200,
      body: { ...acme, parentId: clients.id, updatedAt: expect.any(String) as unknown },
    });
    expect(await folders()).toEqual(
      expect.arrayContaining([answer.body, { ...contracts, parentId: acme.id }]),
    );
  });

  it('records the from- and to-folder names, and nothing for a move to where it already is', async () => {
    const clients = await made('Clients');
    const acme = await made('Acme');
    await move(acme.id, null);
    await emptyAuditLog(harness.databaseUrl);

    await move(acme.id, clients.id);
    await move(acme.id, clients.id);
    await move(acme.id, null);

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([
      {
        activity: 'folder.moved',
        subject: { kind: 'folder', id: acme.id, name: 'Acme' },
        details: { folder: { from: 'Clients', to: null } },
      },
      {
        activity: 'folder.moved',
        subject: { kind: 'folder', id: acme.id, name: 'Acme' },
        details: { folder: { from: null, to: 'Clients' } },
      },
    ]);
  });

  it('moves a folder to the top', async () => {
    const clients = await made('Clients');
    const acme = await made('Acme', clients.id);

    const answer = await move(acme.id, null);

    expect(answer).toMatchObject({ status: 200, body: { id: acme.id, parentId: null } });
    expect(await folders()).toEqual(expect.arrayContaining([answer.body, clients]));
  });

  /** Makes a chain of `levels` nested folders under `parentId` and answers them, outermost first. */
  async function chain(levels: number, prefix: string, parentId: string | null = null) {
    const branch: { id: string }[] = [];
    let parent = parentId;
    for (let level = 1; level <= levels; level++) {
      const folder = await made(`${prefix} ${String(level)}`, parent);
      branch.push(folder);
      parent = folder.id;
    }
    return branch;
  }

  /** The id at `index` of `list`, failing the test when missing. */
  function at(list: { id: string }[], index: number): string {
    const item = list.at(index);
    if (!item) throw new Error(`No folder at ${String(index)}.`);
    return item.id;
  }

  it.each([
    ['itself', (branch: { id: string }[]) => at(branch, 0)],
    ['its own subfolder', (branch: { id: string }[]) => at(branch, 1)],
    ['a folder deeper inside it', (branch: { id: string }[]) => at(branch, 2)],
  ])(
    'refuses moving a folder into %s with 409 folder_inside_itself and changes nothing',
    async (_, target) => {
      const branch = await chain(3, 'Level');
      const before = await folders();

      const answer = await move(at(branch, 0), target(branch));

      expect(answer).toMatchObject({
        status: 409,
        body: {
          code: 'folder_inside_itself',
          detail: "A folder can't go inside itself or one of its own folders.",
        },
      });
      expect(await folders()).toEqual(before);
    },
  );

  it('refuses moving a 3-level branch under level 18 with 409 folder_too_deep and changes nothing', async () => {
    const deep = await chain(18, 'Deep');
    const branch = await chain(3, 'Branch');
    const before = await folders();

    const answer = await move(at(branch, 0), at(deep, 17));

    expect(answer).toMatchObject({
      status: 409,
      body: { code: 'folder_too_deep', detail: 'Folders can be at most 20 levels deep.' },
    });
    expect(await folders()).toEqual(before);
  });

  it('moves a 3-level branch under level 17, filling exactly 20 levels', async () => {
    const deep = await chain(17, 'Deep');
    const branch = await chain(3, 'Branch');

    expect(await move(at(branch, 0), at(deep, 16))).toMatchObject({ status: 200 });
  });

  it('refuses a name already used in the new place, ignoring case, and changes nothing', async () => {
    const clients = await made('Clients');
    const there = await made('ACME', clients.id);
    const acme = await made('Acme');
    const before = await folders();

    const answer = await move(acme.id, clients.id);

    expect(answer).toMatchObject({
      status: 409,
      body: { code: 'folder_name_taken', folder: there },
    });
    expect(await folders()).toEqual(before);
  });

  it('renames and moves in one change, checking the new name in the new place', async () => {
    const clients = await made('Clients');
    await made('Acme', clients.id);
    const folder = await made('Acme');

    const response = await fetch(`${harness.url}/api/v1/folders/${folder.id}`, {
      method: 'PATCH',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Acme Corp', parentId: clients.id }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ name: 'Acme Corp', parentId: clients.id });
    expect((await recordedEntries(harness.url, harness.cookie)).slice(0, 2)).toEqual(
      expect.arrayContaining([
        {
          activity: 'folder.moved',
          subject: { kind: 'folder', id: folder.id, name: 'Acme Corp' },
          details: { folder: { from: null, to: 'Clients' } },
        },
        {
          activity: 'folder.renamed',
          subject: { kind: 'folder', id: folder.id, name: 'Acme Corp' },
          details: { name: { from: 'Acme', to: 'Acme Corp' } },
        },
      ]),
    );
  });

  it.each([
    ['an unknown', () => Promise.resolve('01900000-0000-7000-8000-000000000000')],
    ['a malformed', () => Promise.resolve('not-a-folder')],
    [
      "another organization's",
      async () => {
        const other = await addOtherOrganization(harness.databaseUrl);
        const [row] = await harness.sql(
          `insert into folders (organization_id, name, created_by) values ($1, 'Theirs', $2)
           returning id::text`,
          [other.organizationId, other.userId],
        );
        return String(row?.id);
      },
    ],
  ])('refuses %s new parent with 404 folder_not_found and changes nothing', async (_, idOf) => {
    const folder = await made('Acme');
    const parentId = await idOf();

    const answer = await move(folder.id, parentId);

    expect(answer).toMatchObject({ status: 404, body: { code: 'folder_not_found' } });
    expect(await folders()).toEqual([folder]);
  });

  it('never builds a loop from two opposite moves fired together', async () => {
    for (let round = 0; round < 5; round++) {
      await harness.reset();
      const a = await made('A');
      const b = await made('B');

      const answers = await Promise.all([move(a.id, b.id), move(b.id, a.id)]);

      expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
      expect(answers.find((answer) => answer.status === 409)?.body).toMatchObject({
        code: 'folder_inside_itself',
      });
      const parents = (await folders()).map((folder) => folder.parentId);
      expect(parents).toContain(null);
    }
  });

  it('lets a Member move a folder', async () => {
    const clients = await made('Clients');
    const acme = await made('Acme');
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');

    const answer = await move(acme.id, clients.id, await signIn(harness.url, person));

    expect(answer).toMatchObject({ status: 200, body: { parentId: clients.id } });
  });

  it('refuses a Viewer with 403 not_allowed and changes nothing', async () => {
    const clients = await made('Clients');
    const acme = await made('Acme');
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      email: 'viv@example.com',
    });
    const before = await folders();

    const answer = await move(acme.id, clients.id, await signIn(harness.url, person));

    expect(answer).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    expect(await folders()).toEqual(before);
  });
});
