import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tagColors } from '../database/schema/index.js';
import { recordedEntries } from '../testing/audit.js';
import { addOtherOrganization } from '../testing/documents.js';
import { addOptions, valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('POST /api/v1/fields/:id/options', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof valueCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = valueCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Adds an option to field `fieldId` as the signed-in owner. */
  async function add(fieldId: string, body: unknown) {
    const response = await fetch(`${harness.url}/api/v1/fields/${fieldId}/options`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  const optionNames = async (fieldId: string) =>
    (
      await harness.sql('select name from field_options where field_id = $1 order by position', [
        fieldId,
      ])
    ).map((row) => row.name);

  it('adds the option, with the color sent, and answers it, on no documents yet', async () => {
    const department = await calls.addField('Department', 'select');

    const answer = await add(department, { name: 'Finance', color: 'blue' });

    expect(answer).toEqual({
      status: 201,
      body: { id: expect.any(String) as unknown, name: 'Finance', color: 'blue', documentCount: 0 },
    });
  });

  it('records option.created with its field and color, and nothing for a name taken', async () => {
    const department = await calls.addField('Department', 'select');

    const finance = await add(department, { name: 'Finance', color: 'blue' });
    await add(department, { name: 'FINANCE' });

    expect((await recordedEntries(harness.url, harness.cookie)).slice(0, 2)).toEqual([
      {
        activity: 'option.created',
        subject: { kind: 'option', id: finance.body.id, name: 'Finance' },
        details: { field: 'Department', color: 'blue' },
      },
      expect.objectContaining({ activity: 'field.created' }),
    ]);
  });

  it('gives a multi-select field options too', async () => {
    const regions = await calls.addField('Regions', 'multi_select');

    expect(await add(regions, { name: 'EU' })).toMatchObject({ status: 201, body: { name: 'EU' } });
  });

  it('gives one of the 12 tag colors when none is sent', async () => {
    const department = await calls.addField('Department', 'select');

    const answer = await add(department, { name: 'Finance' });

    expect(tagColors).toContain(answer.body.color);
  });

  it('trims the name and squeezes runs of spaces inside it to one', async () => {
    const department = await calls.addField('Department', 'select');

    const answer = await add(department, { name: '  Human   Resources ' });

    expect(answer).toMatchObject({ status: 201, body: { name: 'Human Resources' } });
  });

  it.each(['', '   '])(
    "refuses the blank name %j with 'Option name can't be empty.'",
    async (name) => {
      const department = await calls.addField('Department', 'select');

      const answer = await add(department, { name });

      expect(answer).toMatchObject({
        status: 400,
        body: {
          code: 'validation_failed',
          errors: [{ field: 'name', message: "Option name can't be empty." }],
        },
      });
      expect(await optionNames(department)).toEqual([]);
    },
  );

  it('accepts a name of 50 characters after trimming and refuses 51', async () => {
    const department = await calls.addField('Department', 'select');

    const fifty = await add(department, { name: ` ${'é'.repeat(50)} ` });
    const fiftyOne = await add(department, { name: 'a'.repeat(51) });

    expect(fifty).toMatchObject({ status: 201, body: { name: 'é'.repeat(50) } });
    expect(fiftyOne).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [{ field: 'name', message: 'Must be at most 50 characters.' }],
      },
    });
  });

  it('refuses a color outside the 12', async () => {
    const department = await calls.addField('Department', 'select');

    const answer = await add(department, { name: 'Finance', color: 'magenta' });

    expect(answer).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'color' }] },
    });
    expect(await optionNames(department)).toEqual([]);
  });

  it('refuses a twin name ignoring case with 409 option_name_taken carrying the existing option', async () => {
    const department = await calls.addField('Department', 'select');
    const finance = await add(department, { name: 'Finance', color: 'green' });

    const twin = await add(department, { name: ' finance ' });

    expect(twin).toEqual({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'option_name_taken',
        detail: "An option named 'Finance' already exists.",
        option: finance.body,
      },
    });
    expect(await optionNames(department)).toEqual(['Finance']);
  });

  it('lets two fields each have their own Finance', async () => {
    const department = await calls.addField('Department', 'select');
    const costCenter = await calls.addField('Cost center', 'multi_select');
    await add(department, { name: 'Finance' });

    expect(await add(costCenter, { name: 'Finance' })).toMatchObject({ status: 201 });
  });

  it('puts each new option at the bottom of the order', async () => {
    const department = await calls.addField('Department', 'select');

    for (const name of ['Legal', 'Finance', 'HR']) await add(department, { name });

    expect(await optionNames(department)).toEqual(['Legal', 'Finance', 'HR']);
  });

  it('accepts the 200th option and refuses the 201st with 409 too_many_options', async () => {
    const department = await calls.addField('Department', 'select');
    await addOptions(harness.databaseUrl, department, 199);

    const twoHundredth = await add(department, { name: 'Finance' });
    const twoHundredFirst = await add(department, { name: 'Legal' });

    expect(twoHundredth.status).toBe(201);
    expect(twoHundredFirst).toEqual({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'too_many_options',
        detail: 'A field can have at most 200 options.',
      },
    });
    expect(await optionNames(department)).toHaveLength(200);
  });

  it('lets exactly 2 of 5 adds at once pass at 198 options, ending with 200', async () => {
    const department = await calls.addField('Department', 'select');
    await addOptions(harness.databaseUrl, department, 198);

    const answers = await Promise.all(
      ['A', 'B', 'C', 'D', 'E'].map((name) => add(department, { name })),
    );

    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 201, 409, 409, 409]);
    expect(
      answers.filter((answer) => answer.status === 409).map((answer) => answer.body.code),
    ).toEqual(['too_many_options', 'too_many_options', 'too_many_options']);
    expect(await optionNames(department)).toHaveLength(200);
  });

  it.each(['text', 'number'])('refuses an option on a %s field with 400', async (type) => {
    const invoice = await calls.addField('Invoice', type);

    const answer = await add(invoice, { name: 'Finance' });

    expect(answer).toMatchObject({
      status: 400,
      body: {
        code: 'field_has_no_options',
        detail: 'Only select and multi-select fields have options.',
      },
    });
    expect(await optionNames(invoice)).toEqual([]);
  });

  it.each(['not-a-uuid', '00000000-0000-7000-8000-000000000000'])(
    'answers 404 field_not_found for the field id %s',
    async (id) => {
      expect(await add(id, { name: 'Finance' })).toMatchObject({
        status: 404,
        body: { code: 'field_not_found' },
      });
    },
  );

  describe("with another organization's field", () => {
    let otherField: string;

    beforeEach(async () => {
      const other = await addOtherOrganization(harness.databaseUrl);
      const [row] = await harness.sql(
        `insert into fields (organization_id, name, type, position, created_by)
         values ($1, 'Department', 'select', 1, $2) returning id::text`,
        [other.organizationId, other.userId],
      );
      otherField = String(row?.id);
    });

    it('answers 404 field_not_found and adds nothing', async () => {
      expect(await add(otherField, { name: 'Finance' })).toMatchObject({
        status: 404,
        body: { code: 'field_not_found' },
      });
      expect(await optionNames(otherField)).toEqual([]);
    });

    it('lets both organizations have their own Finance, and counts the 200 cap per field', async () => {
      await addOptions(harness.databaseUrl, otherField, 199);
      await harness.sql(
        `insert into field_options (field_id, name, color, position) values ($1, 'Finance', 'red', 200)`,
        [otherField],
      );
      const department = await calls.addField('Department', 'select');

      expect(await add(department, { name: 'finance' })).toMatchObject({
        status: 201,
        body: { name: 'finance' },
      });
    });
  });

  describe('in the database', () => {
    let department: string;
    const insert = (name: string, color: string, position: number) =>
      harness.sql(
        `insert into field_options (field_id, name, color, position) values ($1, $2, $3, $4)`,
        [department, name, color, position],
      );

    beforeEach(async () => {
      department = await calls.addField('Department', 'select');
    });

    it('refuses a second FINANCE inserted straight in', async () => {
      await insert('Finance', 'red', 1);

      await expect(insert('FINANCE', 'blue', 2)).rejects.toThrow(/field_options_field_name_unique/);
    });

    it('refuses a color outside the 12 inserted straight in', async () => {
      await expect(insert('Finance', 'magenta', 1)).rejects.toThrow(/violates check constraint/);
    });

    it("deletes a field's options with the field", async () => {
      await add(department, { name: 'Finance' });

      await fetch(`${harness.url}/api/v1/fields/${department}`, {
        method: 'DELETE',
        headers: { cookie: harness.cookie },
      });

      expect(await harness.sql('select count(*)::int as count from field_options')).toEqual([
        { count: 0 },
      ]);
    });
  });
});
