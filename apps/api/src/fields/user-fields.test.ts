import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson } from '../testing/users.js';

describe('user fields and "Allow more than one person"', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** A second user of the organization, so a value can hold two people. */
  let moId: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    moId = (await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member')).userId;
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Calls the api as the signed-in owner and answers status and body. */
  async function call(method: string, path: string, body?: unknown) {
    const response = await fetch(`${harness.url}/api/v1${path}`, {
      method,
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text ? JSON.parse(text) : undefined) as Record<string, unknown>,
    };
  }

  const create = (body: unknown) => call('POST', '/fields', body);
  const update = (id: string, body: unknown) => call('PATCH', `/fields/${id}`, body);

  async function createId(body: unknown): Promise<string> {
    return String((await create(body)).body.id);
  }

  /** Puts `users` in field `fieldId` on document `documentId`, in order, straight into the database. */
  async function putUsers(documentId: string, fieldId: string, users: string[]) {
    for (const [index, userId] of users.entries()) {
      await harness.sql(
        `insert into document_user_values (document_id, field_id, user_id, position)
         values ($1, $2, $3, $4)`,
        [documentId, fieldId, userId, index + 1],
      );
    }
  }

  describe('creating', () => {
    it('makes a one-user user field unless told otherwise', async () => {
      const answer = await create({ name: 'Reviewer', type: 'user' });

      expect(answer).toEqual({
        status: 201,
        body: {
          id: expect.any(String) as unknown,
          name: 'Reviewer',
          type: 'user',
          allowMultiple: false,
          documentCount: 0,
        },
      });
    });

    it('makes a many-user user field with allowMultiple', async () => {
      const answer = await create({ name: 'Approvers', type: 'user', allowMultiple: true });

      expect(answer).toMatchObject({
        status: 201,
        body: { name: 'Approvers', type: 'user', allowMultiple: true },
      });
    });

    it.each(['text', 'number'])(
      'refuses allowMultiple on a %s field with 400 at allowMultiple',
      async (type) => {
        const answer = await create({ name: 'Vendor', type, allowMultiple: false });

        expect(answer).toMatchObject({
          status: 400,
          body: {
            code: 'validation_failed',
            errors: [{ field: 'allowMultiple', message: 'Only user fields take this setting.' }],
          },
        });
        expect(await harness.sql('select id from fields')).toEqual([]);
      },
    );

    it('carries allowMultiple on user fields only in the list', async () => {
      await create({ name: 'Vendor', type: 'text' });
      await create({ name: 'Reviewer', type: 'user' });

      const list = await call('GET', '/fields');

      expect((list.body as { items: unknown[] }).items).toEqual([
        { id: expect.any(String) as unknown, name: 'Vendor', type: 'text', documentCount: 0 },
        {
          id: expect.any(String) as unknown,
          name: 'Reviewer',
          type: 'user',
          allowMultiple: false,
          documentCount: 0,
        },
      ]);
    });
  });

  describe('changing', () => {
    it('turns allowMultiple on and off again while no document holds two people', async () => {
      const id = await createId({ name: 'Reviewer', type: 'user' });

      const on = await update(id, { allowMultiple: true });
      const off = await update(id, { allowMultiple: false });

      expect(on).toMatchObject({ status: 200, body: { id, allowMultiple: true } });
      expect(off).toMatchObject({ status: 200, body: { id, allowMultiple: false } });
    });

    it('changes allowMultiple alongside a rename and a move', async () => {
      const vendor = await createId({ name: 'Vendor', type: 'text' });
      const id = await createId({ name: 'Reviewer', type: 'user' });

      const answer = await update(id, { name: 'Reviewers', allowMultiple: true, before: vendor });

      expect(answer).toMatchObject({
        status: 200,
        body: { id, name: 'Reviewers', allowMultiple: true },
      });
      const list = await call('GET', '/fields');
      expect((list.body as { items: { id: string }[] }).items.map((field) => field.id)).toEqual([
        id,
        vendor,
      ]);
    });

    it.each(['text', 'number'])(
      'refuses allowMultiple on a %s field with 400 at allowMultiple, changing nothing',
      async (type) => {
        const id = await createId({ name: 'Vendor', type });

        const answer = await update(id, { name: 'Supplier', allowMultiple: true });

        expect(answer).toMatchObject({
          status: 400,
          body: {
            code: 'validation_failed',
            errors: [{ field: 'allowMultiple', message: 'Only user fields take this setting.' }],
          },
        });
        expect(await harness.sql('select name from fields')).toEqual([{ name: 'Vendor' }]);
      },
    );

    it('refuses turning it off while documents, trashed ones too, hold more than one person, then passes once trimmed', async () => {
      const id = await createId({ name: 'Reviewers', type: 'user', allowMultiple: true });
      const [first = '', trashed = '', single = ''] = await addDocuments(
        harness.databaseUrl,
        harness.owner,
        3,
      );
      await putUsers(first, id, [harness.owner.userId, moId]);
      await putUsers(trashed, id, [moId, harness.owner.userId]);
      await putUsers(single, id, [moId]);
      await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-02-01T00:00:00Z');

      const refused = await update(id, { name: 'Reviewer', allowMultiple: false });

      expect(refused).toEqual({
        status: 409,
        body: expect.objectContaining({
          code: 'field_has_multiple_people',
          detail: '2 documents have more than one person in Reviewers. Leave one on each first.',
          documentCount: 2,
        }) as unknown,
      });
      expect(await harness.sql('select name, allow_multiple from fields')).toEqual([
        { name: 'Reviewers', allow_multiple: true },
      ]);

      await harness.sql(
        'delete from document_user_values where document_id = $1 and user_id = $2',
        [first, moId],
      );
      const stillOne = await update(id, { allowMultiple: false });
      expect(stillOne).toMatchObject({
        status: 409,
        body: {
          detail: '1 document has more than one person in Reviewers. Leave one on each first.',
          documentCount: 1,
        },
      });

      await harness.sql(
        'delete from document_user_values where document_id = $1 and user_id = $2',
        [trashed, moId],
      );
      expect(await update(id, { allowMultiple: false })).toMatchObject({
        status: 200,
        body: { allowMultiple: false },
      });
    });

    it('turns it on whatever documents hold', async () => {
      const id = await createId({ name: 'Reviewer', type: 'user' });
      const [document = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
      await putUsers(document, id, [moId]);

      expect(await update(id, { allowMultiple: true })).toMatchObject({
        status: 200,
        body: { allowMultiple: true },
      });
    });
  });

  it('counts the documents in use holding people, each once', async () => {
    const id = await createId({ name: 'Reviewers', type: 'user', allowMultiple: true });
    const [first = '', second = '', trashed = ''] = await addDocuments(
      harness.databaseUrl,
      harness.owner,
      3,
    );
    await putUsers(first, id, [harness.owner.userId, moId]);
    await putUsers(second, id, [moId]);
    await putUsers(trashed, id, [moId]);
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-02-01T00:00:00Z');

    const list = await call('GET', '/fields');

    expect(list.body).toMatchObject({ items: [{ id, documentCount: 2 }] });
  });

  it('removes its people from every document, trashed ones too, when deleted', async () => {
    const id = await createId({ name: 'Reviewers', type: 'user', allowMultiple: true });
    const [document = '', trashed = ''] = await addDocuments(harness.databaseUrl, harness.owner, 2);
    await putUsers(document, id, [harness.owner.userId, moId]);
    await putUsers(trashed, id, [moId]);
    await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-02-01T00:00:00Z');

    expect(await call('DELETE', `/fields/${id}`)).toEqual({ status: 204, body: undefined });

    expect(await harness.sql('select * from document_user_values')).toEqual([]);
  });

  it('refuses a text value for a user field at value, and clears its people', async () => {
    const id = await createId({ name: 'Reviewers', type: 'user', allowMultiple: true });
    const [document = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await putUsers(document, id, [harness.owner.userId, moId]);

    const set = await call('PUT', `/documents/${document}/fields/${id}`, { value: 'Ann Lee' });
    const cleared = await call('DELETE', `/documents/${document}/fields/${id}`);

    expect(set).toMatchObject({
      status: 400,
      body: { errors: [{ field: 'value', message: 'Must be a list of user ids.' }] },
    });
    expect(cleared).toMatchObject({ status: 200, body: { id: document } });
    expect(await harness.sql('select * from document_user_values')).toEqual([]);
  });

  describe('the value table', () => {
    it('refuses allowMultiple on a field that is not a user field', async () => {
      await expect(
        harness.sql(
          `insert into fields (organization_id, name, type, position, created_by, allow_multiple)
           values ($1, 'Vendor', 'text', 1, $2, true)`,
          [harness.owner.organizationId, harness.owner.userId],
        ),
      ).rejects.toThrow(/fields_allow_multiple_user_only/);
    });

    it('refuses the same person twice in one field on one document', async () => {
      const id = await createId({ name: 'Reviewers', type: 'user', allowMultiple: true });
      const [document = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
      await putUsers(document, id, [moId]);

      await expect(putUsers(document, id, [moId])).rejects.toThrow(/document_user_values_pkey/);
    });

    it('keeps a named person from being deleted, and goes with the document deleted for good', async () => {
      const id = await createId({ name: 'Reviewer', type: 'user' });
      const [document = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
      const [named] = await harness.sql(
        `insert into users (name, email, password_hash)
         values ('Lin Park', 'lin-' || gen_random_uuid() || '@example.com', 'x') returning id::text`,
      );
      await putUsers(document, id, [String(named?.id)]);

      await expect(harness.sql('delete from users where id = $1', [named?.id])).rejects.toThrow(
        /document_user_values_user_id_users_id_fk/,
      );

      await harness.sql('delete from document_versions');
      await harness.sql('delete from documents');
      expect(await harness.sql('select * from document_user_values')).toEqual([]);
    });
  });
});
