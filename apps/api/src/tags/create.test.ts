import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addOtherOrganization } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { readAuditLog } from '../testing/audit.js';

/** The 12 tag colors, spelled out by hand from the spec. */
const colors = [
  'red',
  'orange',
  'amber',
  'lime',
  'green',
  'teal',
  'cyan',
  'blue',
  'indigo',
  'purple',
  'pink',
  'gray',
];

describe('POST /api/v1/tags', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** A Viewer of the same organization. */
  let viewerCookie: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer');
    viewerCookie = await signIn(harness.url, viewer);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Creates a tag as the signed-in owner (or as `cookie` says). */
  async function create(body: unknown, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/tags`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  it('creates the tag and answers it, used on no documents yet', async () => {
    const answer = await create({ name: 'Invoice', color: 'green' });

    expect(answer).toEqual({
      status: 201,
      body: {
        id: expect.any(String) as unknown,
        name: 'Invoice',
        color: 'green',
        documentCount: 0,
        createdAt: expect.any(String) as unknown,
      },
    });
  });

  it('trims the name and squeezes runs of spaces inside it to one', async () => {
    const answer = await create({ name: '  Acme   Corp ', color: 'blue' });

    expect(answer).toMatchObject({ status: 201, body: { name: 'Acme Corp' } });
  });

  it.each(['', '    '])(
    "refuses the blank name %j with 'Tag name can't be empty.'",
    async (name) => {
      const answer = await create({ name, color: 'blue' });

      expect(answer).toMatchObject({
        status: 400,
        body: {
          code: 'validation_failed',
          errors: [{ field: 'name', message: "Tag name can't be empty." }],
        },
      });
    },
  );

  it('accepts a name of 50 characters after trimming and refuses 51', async () => {
    const fifty = await create({ name: `  ${'é'.repeat(50)}  ` });
    const fiftyOne = await create({ name: 'a'.repeat(51) });

    expect(fifty).toMatchObject({ status: 201, body: { name: 'é'.repeat(50) } });
    expect(fiftyOne).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [{ field: 'name', message: 'Must be at most 50 characters.' }],
      },
    });
  });

  it('refuses a color outside the 12 and unknown fields', async () => {
    const badColor = await create({ name: 'Invoice', color: 'magenta' });
    const unknown = await create({ name: 'Invoice', icon: 'star' });

    expect(badColor).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'color' }] },
    });
    expect(unknown).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'icon', message: 'Unknown field.' }] },
    });
    expect(await harness.sql('select name from tags')).toEqual([]);
  });

  it('accepts each of the 12 colors', async () => {
    for (const color of colors) {
      expect(await create({ name: `Tag ${color}`, color })).toMatchObject({
        status: 201,
        body: { color },
      });
    }
  });

  it('gives a tag created without a color one of the 12', async () => {
    const answer = await create({ name: 'Invoice' });

    expect(answer.status).toBe(201);
    expect(colors).toContain(answer.body.color);
  });

  it('refuses a twin name ignoring case with 409 tag_name_taken carrying the existing tag, keeping the first spelling', async () => {
    const first = await create({ name: 'Invoice', color: 'green' });

    const twin = await create({ name: ' INVOICE ', color: 'red' });

    expect(twin).toEqual({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'tag_name_taken',
        detail: "A tag named 'Invoice' already exists.",
        tag: first.body,
      },
    });
    expect(await harness.sql('select name, color from tags')).toEqual([
      { name: 'Invoice', color: 'green' },
    ]);
  });

  it('lets two organizations each have their own Invoice', async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    await harness.sql(
      `insert into tags (organization_id, name, color, created_by) values ($1, 'Invoice', 'red', $2)`,
      [other.organizationId, other.userId],
    );

    expect(await create({ name: 'invoice', color: 'green' })).toMatchObject({
      status: 201,
      body: { name: 'invoice', color: 'green' },
    });
  });

  it("refuses a Viewer's create with 403 not_allowed before looking at the input", async () => {
    const answer = await create({ name: '' }, viewerCookie);

    expect(answer).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    expect(await harness.sql('select name from tags')).toEqual([]);
  });

  it('refuses a second INVOICE inserted straight into the database', async () => {
    const insert = (name: string) =>
      harness.sql(
        `insert into tags (organization_id, name, color, created_by) values ($1, $2, 'gray', $3)`,
        [harness.owner.organizationId, name, harness.owner.userId],
      );
    await insert('Invoice');

    await expect(insert('INVOICE')).rejects.toThrow(/tags_organization_name_unique/);
  });

  it('gives up with 409 after one more try when the name keeps being taken by a tag gone before it can be read', async () => {
    // Every insert quietly does nothing, as when a colleague's "Invoice" is made, and deleted again,
    // between our insert and our look-up.
    await harness.sql(`create function skip_tag_insert() returns trigger language plpgsql
      as $$ begin return null; end $$`);
    await harness.sql(`create trigger skip_tag_insert before insert on tags
      for each row execute function skip_tag_insert()`);
    try {
      expect(await create({ name: 'Invoice', color: 'green' })).toMatchObject({
        status: 409,
        body: { code: 'tag_name_taken', detail: "A tag named 'Invoice' already exists." },
      });
    } finally {
      await harness.sql('drop trigger skip_tag_insert on tags');
      await harness.sql('drop function skip_tag_insert');
    }
  });

  it.each([
    ['an empty name', "''", "'gray'"],
    ['a 51-character name', "repeat('a', 51)", "'gray'"],
    ['a color outside the 12', "'Invoice'", "'magenta'"],
  ])('refuses %s inserted straight into the database', async (_, name, color) => {
    await expect(
      harness.sql(
        `insert into tags (organization_id, name, color, created_by) values ($1, ${name}, ${color}, $2)`,
        [harness.owner.organizationId, harness.owner.userId],
      ),
    ).rejects.toThrow(/violates check constraint/);
  });

  it('records tag.created with its name and color, and nothing for a name already taken', async () => {
    const answer = await create({ name: 'Invoice', color: 'green' });
    await create({ name: 'INVOICE' });

    expect(await readAuditLog(harness.url, harness.cookie)).toMatchObject([
      {
        activity: 'tag.created',
        doer: { kind: 'person', userId: harness.owner.userId, name: 'Ann Lee' },
        subject: { kind: 'tag', id: answer.body.id, name: 'Invoice' },
        details: { color: 'green' },
      },
    ]);
  });
});
