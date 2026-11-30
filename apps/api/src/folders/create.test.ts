import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addOtherOrganization } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('POST /api/v1/folders', () => {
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

  /** Makes a folder as the signed-in owner (or as `cookie` says). */
  async function create(body: unknown, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/folders`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      location: response.headers.get('location'),
      body: (await response.json()) as Record<string, unknown>,
    };
  }

  /** Every folder of the organization, as the owner sees the list. */
  async function folders() {
    const response = await fetch(`${harness.url}/api/v1/folders`, {
      headers: { cookie: harness.cookie },
    });
    return ((await response.json()) as { items: Record<string, unknown>[] }).items;
  }

  it('makes a folder at the top and answers it with its address', async () => {
    const answer = await create({ name: 'Invoices', parentId: null });

    expect(answer.status).toBe(201);
    expect(answer.body).toEqual({
      id: expect.any(String) as unknown,
      parentId: null,
      name: 'Invoices',
      limited: false,
      documentCount: 0,
      createdAt: expect.any(String) as unknown,
      updatedAt: answer.body.createdAt,
      level: 'manage',
    });
    expect(answer.location).toBe(`/api/v1/folders/${String(answer.body.id)}`);
    expect(await folders()).toEqual([answer.body]);
  });

  /** Makes a folder that must succeed, and answers it. */
  async function made(name: string, parentId: string | null = null) {
    const answer = await create({ name, parentId });
    expect(answer.status).toBe(201);
    return answer.body as { id: string; name: string };
  }

  it('records the new folder with the folder it was made in, and nothing for a refused one', async () => {
    const clients = await made('Clients');
    const acme = await made('Acme', clients.id);
    await create({ name: 'acme', parentId: clients.id });

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([
      {
        activity: 'folder.created',
        subject: { kind: 'folder', id: acme.id, name: 'Acme' },
        details: { folder: 'Clients' },
      },
      {
        activity: 'folder.created',
        subject: { kind: 'folder', id: clients.id, name: 'Clients' },
        details: { folder: null },
      },
    ]);
  });

  it('trims spaces around the name', async () => {
    const answer = await create({ name: '  Tax 2026 \t', parentId: null });

    expect(answer).toMatchObject({ status: 201, body: { name: 'Tax 2026' } });
  });

  it('makes a folder inside another', async () => {
    const parent = await made('Clients');

    const answer = await create({ name: 'Acme', parentId: parent.id });

    expect(answer).toMatchObject({ status: 201, body: { name: 'Acme', parentId: parent.id } });
  });

  it('accepts a name of exactly 255 characters', async () => {
    expect((await create({ name: 'é'.repeat(255), parentId: null })).status).toBe(201);
  });

  it.each([
    ['a blank name', { name: '   ', parentId: null }, 'name', "Folder name can't be empty."],
    [
      'a name over 255 characters',
      { name: 'a'.repeat(256), parentId: null },
      'name',
      'Must be at most 255 characters.',
    ],
    [
      'a name with a slash',
      { name: 'Tax/2026', parentId: null },
      'name',
      "Can't contain / or control characters.",
    ],
    [
      'a name with a control character',
      { name: 'Tax\n2026', parentId: null },
      'name',
      "Can't contain / or control characters.",
    ],
    ['no name', { parentId: null }, 'name', expect.any(String) as unknown],
    ['an unknown field', { name: 'Tax', parentId: null, color: 'red' }, 'color', 'Unknown field.'],
  ])('refuses %s with 400 validation_failed and makes nothing', async (_, body, field, message) => {
    const answer = await create(body);

    expect(answer.status).toBe(400);
    expect(answer.body).toMatchObject({ code: 'validation_failed', errors: [{ field, message }] });
    expect(await folders()).toEqual([]);
  });

  it('refuses a name already used at the top, ignoring case, carrying the existing folder', async () => {
    const existing = await made('Invoices');

    const answer = await create({ name: 'INVOICES', parentId: null });

    expect(answer.status).toBe(409);
    expect(answer.body).toMatchObject({
      code: 'folder_name_taken',
      detail: "A folder named 'Invoices' already exists here.",
      folder: existing,
    });
    expect(await folders()).toEqual([existing]);
  });

  it('refuses a name already used in the same folder, carrying the existing folder', async () => {
    const parent = await made('Clients');
    const existing = await made('Acme', parent.id);

    const answer = await create({ name: ' acme ', parentId: parent.id });

    expect(answer.status).toBe(409);
    expect(answer.body).toMatchObject({
      code: 'folder_name_taken',
      detail: "A folder named 'Acme' already exists here.",
      folder: existing,
    });
    expect(await folders()).toHaveLength(2);
  });

  it('allows the same name in another place', async () => {
    const clients = await made('Clients');
    const suppliers = await made('Suppliers');
    await made('Acme', clients.id);

    expect((await create({ name: 'Acme', parentId: suppliers.id })).status).toBe(201);
    expect((await create({ name: 'Acme', parentId: null })).status).toBe(201);
  });

  it('nests 20 levels deep and refuses a 21st with 409 folder_too_deep', async () => {
    let parentId: string | null = null;
    for (let level = 1; level <= 20; level += 1) {
      parentId = (await made(`Level ${String(level)}`, parentId)).id;
    }

    const answer = await create({ name: 'Level 21', parentId });

    expect(answer.status).toBe(409);
    expect(answer.body).toMatchObject({
      code: 'folder_too_deep',
      detail: 'Folders can be at most 20 levels deep.',
    });
    expect(await folders()).toHaveLength(20);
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
  ])('refuses %s parent with 404 folder_not_found and makes nothing', async (_, parentOf) => {
    const parentId = await parentOf();

    const answer = await create({ name: 'Acme', parentId });

    expect(answer.status).toBe(404);
    expect(answer.body).toMatchObject({ code: 'folder_not_found' });
    expect(await folders()).toEqual([]);
  });

  it('makes one of two folders with the same name sent at once and refuses the other', async () => {
    for (let round = 0; round < 5; round += 1) {
      await harness.reset();

      const answers = await Promise.all([
        create({ name: 'Invoices', parentId: null }),
        create({ name: 'invoices', parentId: null }),
      ]);

      expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
      expect(answers.find(({ status }) => status === 409)?.body).toMatchObject({
        code: 'folder_name_taken',
      });
      expect(await folders()).toHaveLength(1);
    }
  });

  it('lets a Member make a folder', async () => {
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');

    const answer = await create(
      { name: 'Receipts', parentId: null },
      await signIn(harness.url, person),
    );

    expect(answer).toMatchObject({ status: 201, body: { name: 'Receipts' } });
  });

  it('refuses a Viewer with 403 not_allowed before looking anything up, and makes nothing', async () => {
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      email: 'viv@example.com',
    });

    const answer = await create({ name: '', parentId: 'nope' }, await signIn(harness.url, person));

    expect(answer).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    expect(await folders()).toEqual([]);
  });
});
