import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyAuditLog, recordedEntries } from '../testing/audit.js';
import { addOtherOrganization } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('PATCH /api/v1/folders/:id', () => {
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

  /** Changes folder `id` as the signed-in owner (or as `cookie` says). */
  async function rename(id: string, body: unknown, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/folders/${id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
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

  it('renames the folder, trimming the name, and answers it', async () => {
    const folder = await made('Invoces');

    const answer = await rename(folder.id, { name: '  Invoices \t' });

    expect(answer).toEqual({
      status: 200,
      body: { ...folder, name: 'Invoices', updatedAt: expect.any(String) as unknown },
    });
    expect(await folders()).toEqual([answer.body]);
  });

  it('records the old and new name, and nothing for a save that keeps the name', async () => {
    const folder = await made('Invoces');
    await rename(folder.id, { name: 'Invoces' });
    await rename(folder.id, {});
    await emptyAuditLog(harness.databaseUrl);

    await rename(folder.id, { name: 'Invoices' });
    await rename(folder.id, { name: 'INVOICES' });

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([
      {
        activity: 'folder.renamed',
        subject: { kind: 'folder', id: folder.id, name: 'INVOICES' },
        details: { name: { from: 'Invoices', to: 'INVOICES' } },
      },
      {
        activity: 'folder.renamed',
        subject: { kind: 'folder', id: folder.id, name: 'Invoices' },
        details: { name: { from: 'Invoces', to: 'Invoices' } },
      },
    ]);
  });

  it('changes nothing for an empty body', async () => {
    const folder = await made('Invoices');

    expect(await rename(folder.id, {})).toEqual({ status: 200, body: folder });
  });

  it('allows changing only the case of its own name', async () => {
    const folder = await made('invoices');

    const answer = await rename(folder.id, { name: 'Invoices' });

    expect(answer).toMatchObject({ status: 200, body: { id: folder.id, name: 'Invoices' } });
    expect(await folders()).toMatchObject([{ name: 'Invoices' }]);
  });

  it.each([
    ['a blank name', { name: '   ' }, 'name', "Folder name can't be empty."],
    [
      'a name over 255 characters',
      { name: 'a'.repeat(256) },
      'name',
      'Must be at most 255 characters.',
    ],
    ['a name with a slash', { name: 'Tax/2026' }, 'name', "Can't contain / or control characters."],
    [
      'a name with a control character',
      { name: 'Tax\n2026' },
      'name',
      "Can't contain / or control characters.",
    ],
    ['an unknown field', { name: 'Tax', color: 'red' }, 'color', 'Unknown field.'],
  ])(
    'refuses %s with 400 validation_failed and changes nothing',
    async (_, body, field, message) => {
      const folder = await made('Invoices');

      const answer = await rename(folder.id, body);

      expect(answer.status).toBe(400);
      expect(answer.body).toMatchObject({
        code: 'validation_failed',
        errors: [{ field, message }],
      });
      expect(await folders()).toEqual([folder]);
    },
  );

  it('refuses the name of a sibling, ignoring case, carrying it, and changes nothing', async () => {
    const parent = await made('Clients');
    const sibling = await made('Acme', parent.id);
    const folder = await made('Beta', parent.id);

    const answer = await rename(folder.id, { name: ' ACME ' });

    expect(answer.status).toBe(409);
    expect(answer.body).toMatchObject({
      code: 'folder_name_taken',
      detail: "A folder named 'Acme' already exists here.",
      folder: sibling,
    });
    expect(await folders()).toEqual(expect.arrayContaining([folder, sibling]));
  });

  it('allows a name a folder in another place has', async () => {
    const parent = await made('Clients');
    await made('Acme', parent.id);
    const folder = await made('Beta');

    expect(await rename(folder.id, { name: 'Acme' })).toMatchObject({ status: 200 });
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
  ])('refuses %s id with 404 folder_not_found and changes nothing', async (_, idOf) => {
    const id = await idOf();

    const answer = await rename(id, { name: 'Mine now' });

    expect(answer.status).toBe(404);
    expect(answer.body).toMatchObject({ code: 'folder_not_found' });
    expect(await harness.sql(`select name from folders where name = 'Mine now'`)).toEqual([]);
  });

  it('lets a Member rename a folder', async () => {
    const folder = await made('Invoices');
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');

    const answer = await rename(folder.id, { name: 'Bills' }, await signIn(harness.url, person));

    expect(answer).toMatchObject({ status: 200, body: { name: 'Bills' } });
  });

  it('refuses a Viewer with 403 not_allowed before looking anything up, and changes nothing', async () => {
    const folder = await made('Invoices');
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      email: 'viv@example.com',
    });
    const cookie = await signIn(harness.url, person);

    expect(await rename('nope', { name: '' }, cookie)).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await rename(folder.id, { name: 'Bills' }, cookie)).toMatchObject({ status: 403 });
    expect(await folders()).toEqual([folder]);
  });
});
