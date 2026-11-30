import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';
import { readAuditLog } from '../testing/audit.js';

describe('PATCH /api/v1/tags/:id', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** An Admin, a Member and a Viewer of the same organization. */
  let adminCookie: string;
  let memberCookie: string;
  let viewerCookie: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const { organizationId } = harness.owner;
    const person = async (role: 'admin' | 'member' | 'viewer') =>
      signIn(
        harness.url,
        await addPerson(harness.databaseUrl, organizationId, role, {
          email: `${role}@example.com`,
        }),
      );
    adminCookie = await person('admin');
    memberCookie = await person('member');
    viewerCookie = await person('viewer');
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Creates a tag as the owner and answers it. */
  async function create(name: string, color: string) {
    const response = await fetch(`${harness.url}/api/v1/tags`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name, color }),
    });
    return (await response.json()) as Record<string, unknown> & { id: string };
  }

  /** Changes tag `id` as the signed-in owner (or as `cookie` says). */
  async function update(id: string, body: unknown, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/tags/${id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  const storedTags = () => harness.sql('select name, color from tags order by name');

  it('renames the tag, keeping its color, and answers it', async () => {
    const tag = await create('Acme', 'blue');

    const answer = await update(tag.id, { name: '  Acme   Corp ' });

    expect(answer).toEqual({ status: 200, body: { ...tag, name: 'Acme Corp' } });
    expect(await storedTags()).toEqual([{ name: 'Acme Corp', color: 'blue' }]);
  });

  it('recolors the tag, keeping its name', async () => {
    const tag = await create('Acme', 'blue');

    const answer = await update(tag.id, { color: 'pink' });

    expect(answer).toEqual({ status: 200, body: { ...tag, color: 'pink' } });
  });

  it('answers the tag with its document count, and the documents carrying it show the change', async () => {
    const tag = await create('Acme', 'blue');
    const [documentId] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await harness.sql(`insert into document_tags (document_id, tag_id) values ($1, $2)`, [
      documentId,
      tag.id,
    ]);

    const answer = await update(tag.id, { name: 'Acme Corp', color: 'red' });
    const document = await fetch(`${harness.url}/api/v1/documents/${String(documentId)}`, {
      headers: { cookie: harness.cookie },
    });

    expect(answer).toMatchObject({
      status: 200,
      body: { documentCount: 1, name: 'Acme Corp', color: 'red' },
    });
    expect(await document.json()).toMatchObject({
      tags: [{ id: tag.id, name: 'Acme Corp', color: 'red' }],
    });
  });

  it('lets an Admin change a tag too', async () => {
    const tag = await create('Acme', 'blue');

    expect(await update(tag.id, { name: 'Acme Corp', color: 'teal' }, adminCookie)).toMatchObject({
      status: 200,
      body: { name: 'Acme Corp', color: 'teal' },
    });
  });

  it('refuses a rename onto another tag’s name ignoring case with 409 tag_name_taken carrying that tag', async () => {
    const invoice = await create('Invoice', 'green');
    const acme = await create('Acme', 'blue');

    const answer = await update(acme.id, { name: ' INVOICE ', color: 'red' });

    expect(answer).toEqual({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'tag_name_taken',
        detail: "A tag named 'Invoice' already exists.",
        tag: invoice,
      },
    });
    expect(await storedTags()).toEqual([
      { name: 'Acme', color: 'blue' },
      { name: 'Invoice', color: 'green' },
    ]);
  });

  it('lets a tag change only the case of its own name', async () => {
    const tag = await create('invoice', 'green');

    expect(await update(tag.id, { name: 'Invoice' })).toMatchObject({
      status: 200,
      body: { name: 'Invoice' },
    });
  });

  it.each([
    [{ name: '   ' }, 'name', "Tag name can't be empty."],
    [{ name: 'a'.repeat(51) }, 'name', 'Must be at most 50 characters.'],
    [{ color: 'magenta' }, 'color', undefined],
    [{ icon: 'star' }, 'icon', 'Unknown field.'],
  ])('refuses %j with 400 validation_failed', async (body, field, message) => {
    const tag = await create('Acme', 'blue');

    const answer = await update(tag.id, body);

    expect(answer).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [message ? { field, message } : { field }] },
    });
    expect(await storedTags()).toEqual([{ name: 'Acme', color: 'blue' }]);
  });

  it('accepts a name of 50 characters after trimming', async () => {
    const tag = await create('Acme', 'blue');

    expect(await update(tag.id, { name: ` ${'é'.repeat(50)} ` })).toMatchObject({
      status: 200,
      body: { name: 'é'.repeat(50) },
    });
  });

  it.each([
    ['an unknown id', '019a0000-0000-7000-8000-000000000000'],
    ['a malformed id', 'not-a-uuid'],
  ])('answers 404 tag_not_found for %s', async (_, id) => {
    expect(await update(id, { color: 'red' })).toMatchObject({
      status: 404,
      body: { code: 'tag_not_found' },
    });
  });

  it("answers 404 tag_not_found for another organization's tag and leaves it alone", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs] = await harness.sql(
      `insert into tags (organization_id, name, color, created_by)
       values ($1, 'Invoice', 'red', $2) returning id::text`,
      [other.organizationId, other.userId],
    );

    expect(await update(String(theirs?.id), { color: 'green' })).toMatchObject({
      status: 404,
      body: { code: 'tag_not_found' },
    });
    expect(await storedTags()).toEqual([{ name: 'Invoice', color: 'red' }]);
  });

  it('gives up with 409 after one more try when the new name keeps being taken by a tag gone before it can be read', async () => {
    const tag = await create('Acme', 'blue');
    // Every rename clashes, as when a colleague's "Invoice" is made, and deleted again, between our
    // rename and our look-up.
    await harness.sql(`create function clash_tag_update() returns trigger language plpgsql
      as $$ begin
        raise unique_violation using constraint = 'tags_organization_name_unique';
      end $$`);
    await harness.sql(`create trigger clash_tag_update before update on tags
      for each row execute function clash_tag_update()`);
    try {
      expect(await update(tag.id, { name: 'Invoice' })).toMatchObject({
        status: 409,
        body: { code: 'tag_name_taken', detail: "A tag named 'Invoice' already exists." },
      });
    } finally {
      await harness.sql('drop trigger clash_tag_update on tags');
      await harness.sql('drop function clash_tag_update');
    }
    expect(await storedTags()).toEqual([{ name: 'Acme', color: 'blue' }]);
  });

  it.each([
    ['Member', () => memberCookie],
    ['Viewer', () => viewerCookie],
  ])('refuses a %s with 403 not_allowed before looking the tag up', async (_, cookie) => {
    const tag = await create('Acme', 'blue');

    expect(await update(tag.id, { color: 'red' }, cookie())).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await update('not-a-uuid', { name: '' }, cookie())).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await storedTags()).toEqual([{ name: 'Acme', color: 'blue' }]);
  });

  it('records the old and new name and color, and nothing for an edit that changes nothing', async () => {
    const tag = await create('Acme', 'blue');
    await update(tag.id, { name: 'Acme', color: 'blue' });
    await update(tag.id, {});
    await update(tag.id, { name: 'Acme Corp', color: 'pink' });
    await update(tag.id, { color: 'red' });

    const entries = await readAuditLog(harness.url, harness.cookie);

    expect(
      entries
        .filter((entry) => entry.activity === 'tag.edited')
        .map(({ subject, details }) => ({ subject, details })),
    ).toEqual([
      {
        subject: { kind: 'tag', id: tag.id, name: 'Acme Corp' },
        details: { color: { from: 'pink', to: 'red' } },
      },
      {
        subject: { kind: 'tag', id: tag.id, name: 'Acme Corp' },
        details: { name: { from: 'Acme', to: 'Acme Corp' }, color: { from: 'blue', to: 'pink' } },
      },
    ]);
  });

  it('records a rename that only changes the case', async () => {
    const tag = await create('acme', 'blue');

    await update(tag.id, { name: 'ACME' });

    expect((await readAuditLog(harness.url, harness.cookie))[0]).toMatchObject({
      activity: 'tag.edited',
      details: { name: { from: 'acme', to: 'ACME' } },
    });
  });
});
