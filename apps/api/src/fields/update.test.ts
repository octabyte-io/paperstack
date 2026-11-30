import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization } from '../testing/documents.js';
import { recordedEntries } from '../testing/audit.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

/** A field as the api answers it. */
type Made = Record<string, unknown> & { id: string };

/** The four fields the move tests make. */
interface Fields {
  amount: Made;
  vendor: Made;
  due: Made;
  total: Made;
}

describe('PATCH /api/v1/fields/:id', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** A Member and a Viewer of the same organization. */
  let memberCookie: string;
  let viewerCookie: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    const { organizationId } = harness.owner;
    const member = await addPerson(harness.databaseUrl, organizationId, 'member');
    const viewer = await addPerson(harness.databaseUrl, organizationId, 'viewer', {
      email: 'vi@example.com',
    });
    memberCookie = await signIn(harness.url, member);
    viewerCookie = await signIn(harness.url, viewer);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Creates a field as the owner and answers it. */
  async function create(name: string, type = 'text') {
    const response = await fetch(`${harness.url}/api/v1/fields`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name, type }),
    });
    return (await response.json()) as Made;
  }

  /** Changes field `id` as the signed-in owner (or as `cookie` says). */
  async function update(id: string, body: unknown, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/fields/${id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** The names of the organization's fields, as the list answers them, in its order. */
  async function listedNames() {
    const response = await fetch(`${harness.url}/api/v1/fields`, {
      headers: { cookie: harness.cookie },
    });
    const list = (await response.json()) as { items: { name: string }[] };
    return list.items.map((field) => field.name);
  }

  describe('renaming', () => {
    it('trims and squeezes the new name, keeps the type, and answers the field', async () => {
      const field = await create('Amount', 'number');

      const answer = await update(field.id, { name: '  Total   Amount ' });

      expect(answer).toEqual({ status: 200, body: { ...field, name: 'Total Amount' } });
      expect(await listedNames()).toEqual(['Total Amount']);
    });

    it("keeps a select field's type and options, and answers them", async () => {
      const field = await create('Department', 'select');
      const finance = await fetch(`${harness.url}/api/v1/fields/${field.id}/options`, {
        method: 'POST',
        headers: { cookie: harness.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Finance', color: 'green' }),
      }).then((response) => response.json());

      const answer = await update(field.id, { name: 'Team' });

      expect(answer).toEqual({
        status: 200,
        body: { ...field, name: 'Team', type: 'select', options: [finance] },
      });
    });

    it.each([
      ['a blank name', '   ', "Field name can't be empty."],
      ['a 51-character name', 'a'.repeat(51), 'Must be at most 50 characters.'],
    ])('refuses %s', async (_, name, message) => {
      const field = await create('Amount');

      const answer = await update(field.id, { name });

      expect(answer).toMatchObject({
        status: 400,
        body: { code: 'validation_failed', errors: [{ field: 'name', message }] },
      });
      expect(await listedNames()).toEqual(['Amount']);
    });

    it("refuses another field's name ignoring case with 409 field_name_taken carrying that field", async () => {
      const amount = await create('Amount', 'number');
      const vendor = await create('Vendor');

      const answer = await update(vendor.id, { name: ' AMOUNT ' });

      expect(answer).toEqual({
        status: 409,
        body: {
          type: 'about:blank',
          title: 'Conflict',
          status: 409,
          code: 'field_name_taken',
          detail: "A field named 'Amount' already exists.",
          field: amount,
        },
      });
      expect(await listedNames()).toEqual(['Amount', 'Vendor']);
    });

    it('lets a field change only the case of its own name', async () => {
      const field = await create('amount');

      const answer = await update(field.id, { name: 'Amount' });

      expect(answer).toEqual({ status: 200, body: { ...field, name: 'Amount' } });
    });

    it('keeps every value and leaves the documents’ updated time alone', async () => {
      const field = await create('Vendor');
      const [documentId] = await addDocuments(harness.databaseUrl, harness.owner, 1);
      await harness.sql(
        `insert into document_text_values (document_id, field_id, value) values ($1, $2, 'Acme')`,
        [documentId, field.id],
      );
      const updatedTime = () =>
        harness.sql('select updated_at from documents where id = $1', [documentId]);
      const before = await updatedTime();

      const answer = await update(field.id, { name: 'Supplier' });

      expect(answer).toEqual({
        status: 200,
        body: { ...field, name: 'Supplier', documentCount: 1 },
      });
      expect(await harness.sql('select value from document_text_values')).toEqual([
        { value: 'Acme' },
      ]);
      expect(await updatedTime()).toEqual(before);
    });

    it('refuses a change of type and any other unknown key', async () => {
      const field = await create('Amount', 'number');

      const answer = await update(field.id, { type: 'text' });

      expect(answer).toMatchObject({
        status: 400,
        body: { code: 'validation_failed', errors: [{ field: 'type', message: 'Unknown field.' }] },
      });
    });

    it('answers an empty change with the field unchanged', async () => {
      const field = await create('Amount', 'number');

      expect(await update(field.id, {})).toEqual({ status: 200, body: field });
    });
  });

  describe('moving', () => {
    /** Creates Amount, Vendor, Due and Total, in that order, and answers them by name. */
    async function fourFields() {
      const amount = await create('Amount', 'number');
      const vendor = await create('Vendor');
      const due = await create('Due');
      const total = await create('Total', 'number');
      return { amount, vendor, due, total };
    }

    it('puts the field directly above the field `before` names, answering it unchanged', async () => {
      const { amount, total } = await fourFields();

      const answer = await update(total.id, { before: amount.id });

      expect(answer).toEqual({ status: 200, body: total });
      expect(await listedNames()).toEqual(['Total', 'Amount', 'Vendor', 'Due']);
    });

    it('moves a field down to sit above a later one', async () => {
      const { amount, total } = await fourFields();

      await update(amount.id, { before: total.id });

      expect(await listedNames()).toEqual(['Vendor', 'Due', 'Amount', 'Total']);
    });

    it('moves the field to the end when `before` is null', async () => {
      const { vendor } = await fourFields();

      const answer = await update(vendor.id, { before: null });

      expect(answer).toEqual({ status: 200, body: vendor });
      expect(await listedNames()).toEqual(['Amount', 'Due', 'Total', 'Vendor']);
    });

    it.each([
      ['itself', ({ due }: Fields) => due.id],
      ['the field already below it', ({ total }: Fields) => total.id],
    ])('changes nothing when `before` names %s', async (_, before) => {
      const made = await fourFields();

      const answer = await update(made.due.id, { before: before(made) });

      expect(answer).toEqual({ status: 200, body: made.due });
      expect(await listedNames()).toEqual(['Amount', 'Vendor', 'Due', 'Total']);
    });

    it('changes nothing when the last field moves to the end', async () => {
      const { total } = await fourFields();

      expect(await update(total.id, { before: null })).toEqual({ status: 200, body: total });
      expect(await listedNames()).toEqual(['Amount', 'Vendor', 'Due', 'Total']);
    });

    it('renames and moves in one call', async () => {
      const { amount, due } = await fourFields();

      const answer = await update(due.id, { name: 'Due on', before: amount.id });

      expect(answer).toEqual({ status: 200, body: { ...due, name: 'Due on' } });
      expect(await listedNames()).toEqual(['Due on', 'Amount', 'Vendor', 'Total']);
    });

    it('keeps one field in each place when many moves come at once', async () => {
      const { amount, vendor, due, total } = await fourFields();

      const answers = await Promise.all([
        update(total.id, { before: amount.id }),
        update(amount.id, { before: null }),
        update(vendor.id, { before: total.id }),
        update(due.id, { before: vendor.id }),
      ]);

      expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200]);
      const positions = await harness.sql('select position from fields');
      expect(new Set(positions.map((row) => row.position)).size).toBe(4);
    });

    it.each([
      ['an unknown', () => '00000000-0000-4000-8000-000000000000'],
      ['a malformed', () => 'not-a-uuid'],
    ])('answers %s `before` with 404 field_not_found, moving nothing', async (_, before) => {
      const { amount } = await fourFields();

      const answer = await update(amount.id, { name: 'Total due', before: before() });

      expect(answer).toMatchObject({ status: 404, body: { code: 'field_not_found' } });
      expect(await listedNames()).toEqual(['Amount', 'Vendor', 'Due', 'Total']);
    });

    it("answers another organization's field as `before` with 404 field_not_found", async () => {
      const { amount } = await fourFields();
      const other = await addOtherOrganization(harness.databaseUrl);
      const [theirs] = await harness.sql(
        `insert into fields (organization_id, name, type, position, created_by)
         values ($1, 'Amount', 'number', 1, $2) returning id`,
        [other.organizationId, other.userId],
      );

      const answer = await update(amount.id, { before: String(theirs?.id) });

      expect(answer).toMatchObject({ status: 404, body: { code: 'field_not_found' } });
      expect(await listedNames()).toEqual(['Amount', 'Vendor', 'Due', 'Total']);
    });
  });

  describe('finding the field', () => {
    it.each([
      ['an unknown id', () => '00000000-0000-4000-8000-000000000000'],
      ['a malformed id', () => 'not-a-uuid'],
    ])('answers %s with 404 field_not_found', async (_, id) => {
      expect(await update(id(), { name: 'Total' })).toEqual({
        status: 404,
        body: {
          type: 'about:blank',
          title: 'Not Found',
          status: 404,
          code: 'field_not_found',
          detail: 'This field does not exist or you cannot see it.',
        },
      });
    });

    it("answers another organization's field with 404 field_not_found, leaving it alone", async () => {
      const other = await addOtherOrganization(harness.databaseUrl);
      const [theirs] = await harness.sql(
        `insert into fields (organization_id, name, type, position, created_by)
         values ($1, 'Amount', 'number', 1, $2) returning id`,
        [other.organizationId, other.userId],
      );

      const answer = await update(String(theirs?.id), { name: 'Mine now' });

      expect(answer).toMatchObject({ status: 404, body: { code: 'field_not_found' } });
      expect(await harness.sql('select name from fields')).toEqual([{ name: 'Amount' }]);
    });

    it.each([
      ['Member', () => memberCookie],
      ['Viewer', () => viewerCookie],
    ])('refuses a %s with 403 not_allowed before any lookup', async (_, cookie) => {
      const answer = await update('not-a-uuid', { name: '' }, cookie());

      expect(answer).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
    });
  });

  describe('recording', () => {
    /** The field.edited entries, newest first, without the activity. */
    async function edits() {
      return (await recordedEntries(harness.url, harness.cookie))
        .filter((entry) => entry.activity === 'field.edited')
        .map(({ subject, details }) => ({ subject, details }));
    }

    it('records the old and new name and place of a field renamed and moved', async () => {
      const amount = await create('Amount', 'number');
      await create('Vendor');
      const due = await create('Due');

      await update(due.id, { name: 'Due on', before: amount.id });

      expect(await edits()).toEqual([
        {
          subject: { kind: 'field', id: due.id, name: 'Due on' },
          details: { name: { from: 'Due', to: 'Due on' }, place: { from: 3, to: 1 } },
        },
      ]);
    });

    it('records allowing several people, and turning it off again', async () => {
      const reviewers = await create('Reviewers', 'user');

      await update(reviewers.id, { allowMultiple: true });
      await update(reviewers.id, { allowMultiple: false });

      expect(await edits()).toEqual([
        {
          subject: { kind: 'field', id: reviewers.id, name: 'Reviewers' },
          details: { allowMultiple: { from: true, to: false } },
        },
        {
          subject: { kind: 'field', id: reviewers.id, name: 'Reviewers' },
          details: { allowMultiple: { from: false, to: true } },
        },
      ]);
    });

    it('records a rename that only changes the case', async () => {
      const amount = await create('Amount', 'number');

      await update(amount.id, { name: 'AMOUNT' });

      expect(await edits()).toEqual([
        {
          subject: { kind: 'field', id: amount.id, name: 'AMOUNT' },
          details: { name: { from: 'Amount', to: 'AMOUNT' } },
        },
      ]);
    });

    it('records nothing for a save that changes nothing, or one refused', async () => {
      const amount = await create('Amount', 'number');
      const vendor = await create('Vendor');
      const reviewers = await create('Reviewers', 'user');

      await update(amount.id, {});
      await update(amount.id, { name: 'Amount' });
      await update(amount.id, { before: amount.id });
      await update(amount.id, { before: vendor.id });
      await update(reviewers.id, { before: null, allowMultiple: false });
      await update(vendor.id, { name: 'amount' });
      await update(vendor.id, { allowMultiple: true });

      expect(await edits()).toEqual([]);
    });
  });
});
