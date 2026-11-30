import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addOtherOrganization } from '../testing/documents.js';
import { recordedEntries } from '../testing/audit.js';
import { addFields } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('POST /api/v1/fields', () => {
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

  /** Creates a field as the signed-in owner (or as `cookie` says). */
  async function create(body: unknown, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/fields`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  const fieldNames = async () =>
    (await harness.sql('select name from fields order by position')).map((row) => row.name);

  it('records field.created with its type, and nothing for a create refused', async () => {
    const amount = await create({ name: 'Amount', type: 'number' });
    const reviewers = await create({ name: 'Reviewers', type: 'user', allowMultiple: true });
    await create({ name: 'AMOUNT', type: 'text' });

    expect(await recordedEntries(harness.url, harness.cookie)).toEqual([
      {
        activity: 'field.created',
        subject: { kind: 'field', id: reviewers.body.id, name: 'Reviewers' },
        details: { type: 'user', allowMultiple: true },
      },
      {
        activity: 'field.created',
        subject: { kind: 'field', id: amount.body.id, name: 'Amount' },
        details: { type: 'number' },
      },
    ]);
  });

  it('creates the field and answers it, filled on no documents yet', async () => {
    const answer = await create({ name: 'Amount', type: 'number' });

    expect(answer).toEqual({
      status: 201,
      body: { id: expect.any(String) as unknown, name: 'Amount', type: 'number', documentCount: 0 },
    });
  });

  it.each(['select', 'multi_select'])('creates a %s field with no options yet', async (type) => {
    const answer = await create({ name: 'Department', type });

    expect(answer).toEqual({
      status: 201,
      body: {
        id: expect.any(String) as unknown,
        name: 'Department',
        type,
        documentCount: 0,
        options: [],
      },
    });
  });

  it('trims the name and squeezes runs of spaces inside it to one', async () => {
    const answer = await create({ name: '  Invoice   Number ', type: 'text' });

    expect(answer).toMatchObject({ status: 201, body: { name: 'Invoice Number', type: 'text' } });
  });

  it.each(['', '    '])(
    "refuses the blank name %j with 'Field name can't be empty.'",
    async (name) => {
      const answer = await create({ name, type: 'text' });

      expect(answer).toMatchObject({
        status: 400,
        body: {
          code: 'validation_failed',
          errors: [{ field: 'name', message: "Field name can't be empty." }],
        },
      });
    },
  );

  it('accepts a name of 50 characters after trimming and refuses 51', async () => {
    const fifty = await create({ name: `  ${'é'.repeat(50)}  `, type: 'text' });
    const fiftyOne = await create({ name: 'a'.repeat(51), type: 'text' });

    expect(fifty).toMatchObject({ status: 201, body: { name: 'é'.repeat(50) } });
    expect(fiftyOne).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [{ field: 'name', message: 'Must be at most 50 characters.' }],
      },
    });
  });

  it('refuses an unknown type, a missing type and unknown fields', async () => {
    const badType = await create({ name: 'Due', type: 'time' });
    const noType = await create({ name: 'Due' });
    const unknown = await create({ name: 'Due', type: 'text', required: true });

    expect(badType).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [
          {
            field: 'type',
            message:
              'Must be one of: text, number, user, select, multi_select, date, date_time, link, yes_no.',
          },
        ],
      },
    });
    expect(noType).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'type', message: 'Required.' }] },
    });
    expect(unknown).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [{ field: 'required', message: 'Unknown field.' }],
      },
    });
    expect(await fieldNames()).toEqual([]);
  });

  it('refuses a twin name ignoring case with 409 field_name_taken carrying the existing field, keeping the first spelling', async () => {
    const first = await create({ name: 'Amount', type: 'number' });

    const twin = await create({ name: ' AMOUNT ', type: 'text' });

    expect(twin).toEqual({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'field_name_taken',
        detail: "A field named 'Amount' already exists.",
        field: first.body,
      },
    });
    expect(await harness.sql('select name, type from fields')).toEqual([
      { name: 'Amount', type: 'number' },
    ]);
  });

  it('accepts the 100th field and refuses the 101st with 409 too_many_fields', async () => {
    await addFields(harness.databaseUrl, harness.owner, 99);

    const hundredth = await create({ name: 'Amount', type: 'number' });
    const hundredFirst = await create({ name: 'Total', type: 'number' });

    expect(hundredth.status).toBe(201);
    expect(hundredFirst).toEqual({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'too_many_fields',
        detail: 'An organization can have at most 100 fields.',
      },
    });
    expect(await harness.sql('select count(*)::int as count from fields')).toEqual([
      { count: 100 },
    ]);
  });

  it('lets exactly 2 of 5 creates at once pass at 98 fields, ending with 100', async () => {
    await addFields(harness.databaseUrl, harness.owner, 98);

    const answers = await Promise.all(
      ['A', 'B', 'C', 'D', 'E'].map((name) => create({ name, type: 'text' })),
    );

    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 201, 409, 409, 409]);
    expect(answers.filter((answer) => answer.status === 409)).toEqual(
      Array.from(
        { length: 3 },
        () =>
          expect.objectContaining({
            body: expect.objectContaining({ code: 'too_many_fields' }) as unknown,
          }) as unknown,
      ),
    );
    expect(await harness.sql('select count(*)::int as count from fields')).toEqual([
      { count: 100 },
    ]);
  });

  it('lets two organizations each have their own Amount, and counts the 100 cap per organization', async () => {
    const other = await addOtherOrganization(harness.databaseUrl);
    await addFields(harness.databaseUrl, other, 99);
    await harness.sql(
      `insert into fields (organization_id, name, type, position, created_by)
       values ($1, 'Amount', 'number', 100, $2)`,
      [other.organizationId, other.userId],
    );

    expect(await create({ name: 'amount', type: 'number' })).toMatchObject({
      status: 201,
      body: { name: 'amount' },
    });
  });

  it.each([
    ['Member', () => memberCookie],
    ['Viewer', () => viewerCookie],
  ])(
    "refuses a %s's create with 403 not_allowed before looking at the input",
    async (_, cookie) => {
      const answer = await create({ name: '' }, cookie());

      expect(answer).toMatchObject({ status: 403, body: { code: 'not_allowed' } });
      expect(await fieldNames()).toEqual([]);
    },
  );

  it('refuses a second INVOICE NUMBER inserted straight into the database', async () => {
    const insert = (name: string, position: number) =>
      harness.sql(
        `insert into fields (organization_id, name, type, position, created_by)
         values ($1, $2, 'text', $3, $4)`,
        [harness.owner.organizationId, name, position, harness.owner.userId],
      );
    await insert('Invoice Number', 1);

    await expect(insert('INVOICE NUMBER', 2)).rejects.toThrow(/fields_organization_name_unique/);
  });

  it.each([
    ['an empty name', "''", "'text'"],
    ['a 51-character name', "repeat('a', 51)", "'text'"],
    ['an unknown type', "'Due'", "'time'"],
  ])('refuses %s inserted straight into the database', async (_, name, type) => {
    await expect(
      harness.sql(
        `insert into fields (organization_id, name, type, position, created_by)
         values ($1, ${name}, ${type}, 1, $2)`,
        [harness.owner.organizationId, harness.owner.userId],
      ),
    ).rejects.toThrow(/violates check constraint/);
  });
});
