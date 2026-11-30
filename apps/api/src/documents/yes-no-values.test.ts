import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { fieldQuery } from '../testing/field-filter.js';
import { valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('yes/no values on PUT and DELETE /api/v1/documents/{id}/fields/{fieldId}', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof valueCalls>;
  /** Mo Diaz, a Member of the same organization. */
  let member: { userId: string; cookie: string };

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = valueCalls(harness);
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    member = { userId: person.userId, cookie: await signIn(harness.url, person) };
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** One document added by the owner a while ago, and a yes/no field named Paid. */
  async function documentWithPaid(): Promise<{ id: string; paid: string }> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-02T03:04:05Z');
    return { id: String(id), paid: await calls.addField('Paid', 'yes_no') };
  }

  /** The `400` that refuses a value, with its one message on `value`. */
  const refused = (message: string) => ({
    status: 400,
    body: expect.objectContaining({
      code: 'validation_failed',
      errors: [{ field: 'value', message }],
    }) as unknown,
  });

  it('makes a yes/no field', async () => {
    const response = await fetch(`${harness.url}/api/v1/fields`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Paid', type: 'yes_no' }),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id: expect.any(String) as unknown,
      name: 'Paid',
      type: 'yes_no',
      documentCount: 0,
    });
  });

  it.each([true, false])('answers %s back as JSON, kept in values', async (answer) => {
    const { id, paid } = await documentWithPaid();

    const saved = await calls.set(id, paid, answer, member.cookie);

    expect(saved).toMatchObject({
      status: 200,
      body: { values: [{ fieldId: paid, value: answer }] },
    });
    expect((await calls.view(id)).body).toMatchObject({
      values: [{ fieldId: paid, value: answer }],
    });
  });

  it('counts a "No" as filled in', async () => {
    const { id, paid } = await documentWithPaid();
    await calls.set(id, paid, false);

    const listed = await fetch(`${harness.url}/api/v1/fields`, {
      headers: { cookie: harness.cookie },
    });

    expect(await listed.json()).toMatchObject({ items: [{ id: paid, documentCount: 1 }] });
  });

  it.each([null, 'yes', 'true', 0, 1, '', '   ', [true], { value: true }])(
    'refuses %j with "Choose yes or no." and keeps the answer there',
    async (value) => {
      const { id, paid } = await documentWithPaid();
      await calls.set(id, paid, true);

      expect(await calls.set(id, paid, value)).toEqual(refused('Choose yes or no.'));
      expect((await calls.view(id)).body).toMatchObject({
        values: [{ fieldId: paid, value: true }],
      });
    },
  );

  it('finds a "No" as filled and a not-set answer as empty in the documents list', async () => {
    const { id: answeredNo, paid } = await documentWithPaid();
    await calls.set(answeredNo, paid, false);
    const [notSet] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    const list = async (condition: string) => {
      const response = await fetch(`${harness.url}/api/v1/documents${fieldQuery(condition)}`, {
        headers: { cookie: harness.cookie },
      });
      const page = (await response.json()) as { items: { id: string }[] };
      return page.items.map((item) => item.id);
    };

    expect(await list(`${paid}:filled`)).toEqual([answeredNo]);
    expect(await list(`${paid}:empty`)).toEqual([notSet]);
  });

  it('clears only with DELETE, leaving it missing from values', async () => {
    const { id, paid } = await documentWithPaid();
    await calls.set(id, paid, false);

    const cleared = await calls.clear(id, paid);

    expect(cleared).toMatchObject({ status: 200, body: { values: [] } });
    expect((await calls.view(id)).body).toMatchObject({ values: [] });
  });

  it('moves updated at and by only on a real change', async () => {
    const { id, paid } = await documentWithPaid();
    const before = (await calls.view(id)).body;

    const first = await calls.set(id, paid, false, member.cookie);
    expect(first.body).toMatchObject({ updatedBy: { id: member.userId } });
    expect(first.body.updatedAt).not.toBe(before.updatedAt);

    const again = await calls.set(id, paid, false);
    expect(again).toEqual({ status: 200, body: { ...first.body, level: 'manage' } });

    const changed = await calls.set(id, paid, true);
    expect(changed.body).toMatchObject({ updatedBy: { id: harness.owner.userId } });
  });

  it('answers 404 document_not_found for a document in the Trash', async () => {
    const { id, paid } = await documentWithPaid();
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-03-01T10:00:00Z');

    expect(await calls.set(id, paid, true)).toMatchObject({
      status: 404,
      body: { code: 'document_not_found' },
    });
    expect(await calls.clear(id, paid)).toMatchObject({
      status: 404,
      body: { code: 'document_not_found' },
    });
  });

  it('gives a text field its own message for true', async () => {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    const vendor = await calls.addField('Vendor', 'text');

    expect(await calls.set(String(id), vendor, true)).toEqual(refused('Must be a string.'));
  });
});
