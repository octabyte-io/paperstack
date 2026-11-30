import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { recordedEntries } from '../testing/audit.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('DELETE /api/v1/fields/:id', () => {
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

  /** Calls the api as the signed-in owner (or as `cookie` says) and answers status and body. */
  async function call(method: string, path: string, cookie = harness.cookie, body?: unknown) {
    const response = await fetch(`${harness.url}/api/v1${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
  }

  async function create(name: string, type: 'text' | 'number'): Promise<string> {
    const { body } = await call('POST', '/fields', harness.cookie, { name, type });
    return (body as { id: string }).id;
  }

  const remove = (id: string, cookie = harness.cookie) => call('DELETE', `/fields/${id}`, cookie);

  it('records field.deleted with the name and type the field had, once', async () => {
    const amount = await create('Amount', 'number');

    await remove(amount);
    await remove(amount);

    expect((await recordedEntries(harness.url, harness.cookie)).slice(0, 2)).toEqual([
      {
        activity: 'field.deleted',
        subject: { kind: 'field', id: amount, name: 'Amount' },
        details: { type: 'number' },
      },
      expect.objectContaining({ activity: 'field.created' }),
    ]);
  });

  it('removes its values from every document, trashed ones too, and leaves the documents alone', async () => {
    const [first, second, trashed] = await addDocuments(harness.databaseUrl, harness.owner, 3);
    const ids = [String(first), String(second), String(trashed)];
    const amount = await create('Amount', 'number');
    const vendor = await create('Vendor', 'text');
    for (const id of ids)
      await call('PUT', `/documents/${id}/fields/${amount}`, harness.cookie, { value: '12.50' });
    await call('PUT', `/documents/${String(first)}/fields/${vendor}`, harness.cookie, {
      value: 'Acme',
    });
    await putInTrash(harness.databaseUrl, [String(trashed)], harness.owner, '2026-02-01T00:00:00Z');
    const updatedBefore = await harness.sql(
      'select id::text, updated_at from documents order by id',
    );
    const eventsBefore = await harness.sql('select id from events order by id');

    expect(await remove(amount)).toEqual({ status: 204, body: undefined });

    // One click never floods the line: its own field.deleted and no per-document events.
    expect(
      await harness.sql('select name from events where not (id = any($1::uuid[]))', [
        eventsBefore.map(({ id }) => String(id)),
      ]),
    ).toEqual([{ name: 'field.deleted' }]);
    expect(await call('POST', `/trash/${String(trashed)}/restore`)).toMatchObject({ status: 204 });
    const views = await Promise.all(ids.map((id) => call('GET', `/documents/${id}`)));
    expect(views.map((view) => (view.body as { values: unknown }).values)).toEqual([
      [{ fieldId: vendor, value: 'Acme' }],
      [],
      [],
    ]);
    expect(await harness.sql('select id::text, updated_at from documents order by id')).toEqual(
      updatedBefore,
    );
    expect(await call('GET', '/fields')).toMatchObject({
      status: 200,
      body: { items: [{ id: vendor, name: 'Vendor' }] },
    });
  });

  it('answers 404 field_not_found for a field already deleted', async () => {
    const amount = await create('Amount', 'number');
    await remove(amount);

    expect(await remove(amount)).toMatchObject({ status: 404, body: { code: 'field_not_found' } });
  });

  it('lets an Admin delete a field too', async () => {
    const amount = await create('Amount', 'number');

    expect(await remove(amount, adminCookie)).toEqual({ status: 204, body: undefined });
  });

  it.each([
    ['an unknown id', '019a0000-0000-7000-8000-000000000000'],
    ['a malformed id', 'not-a-uuid'],
  ])('answers 404 field_not_found for %s', async (_, id) => {
    expect(await remove(id)).toMatchObject({ status: 404, body: { code: 'field_not_found' } });
  });

  it("answers 404 field_not_found for another organization's field and leaves it alone", async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs] = await harness.sql(
      `insert into fields (organization_id, name, type, position, created_by)
       values ($1, 'Amount', 'number', 1, $2) returning id::text`,
      [other.organizationId, other.userId],
    );

    expect(await remove(String(theirs?.id))).toMatchObject({
      status: 404,
      body: { code: 'field_not_found' },
    });
    expect(await harness.sql('select name from fields')).toEqual([{ name: 'Amount' }]);
  });

  it.each([
    ['Member', () => memberCookie],
    ['Viewer', () => viewerCookie],
  ])('refuses a %s with 403 not_allowed before looking the field up', async (_, cookie) => {
    const amount = await create('Amount', 'number');

    expect(await remove(amount, cookie())).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await remove('not-a-uuid', cookie())).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await harness.sql('select name from fields')).toEqual([{ name: 'Amount' }]);
  });
});
