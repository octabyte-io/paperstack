import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordedEntries } from '../testing/audit.js';
import { addOtherOrganization } from '../testing/documents.js';
import { valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('PATCH /api/v1/fields/:id/options/:optionId', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof valueCalls>;
  let department: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = valueCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
    department = await calls.addField('Department', 'select');
  });

  afterAll(async () => {
    await harness.stop();
  });

  async function answer(response: Response) {
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  /** Adds an option to field `fieldId` as the signed-in owner and answers it. */
  async function add(fieldId: string, name: string, color = 'gray') {
    const response = await fetch(`${harness.url}/api/v1/fields/${fieldId}/options`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name, color }),
    });
    return (await response.json()) as { id: string; name: string; color: string };
  }

  /** Changes option `optionId` of field `fieldId` as the signed-in owner. */
  async function change(fieldId: string, optionId: string, body: unknown) {
    return answer(
      await fetch(`${harness.url}/api/v1/fields/${fieldId}/options/${optionId}`, {
        method: 'PATCH',
        headers: { cookie: harness.cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  }

  /** The field's options as `GET /api/v1/fields` lists them. */
  async function listed(fieldId: string) {
    const list = await answer(
      await fetch(`${harness.url}/api/v1/fields`, { headers: { cookie: harness.cookie } }),
    );
    const items = list.body.items as { id: string; options?: { name: string; color: string }[] }[];
    return items.find((field) => field.id === fieldId)?.options;
  }

  it('renames the option, keeping its color, and answers it', async () => {
    const hr = await add(department, 'HR', 'green');

    const answered = await change(department, hr.id, { name: '  People ' });

    expect(answered).toEqual({
      status: 200,
      body: { id: hr.id, name: 'People', color: 'green', documentCount: 0 },
    });
    expect(await listed(department)).toEqual([
      { id: hr.id, name: 'People', color: 'green', documentCount: 0 },
    ]);
  });

  it('recolors the option, keeping its name', async () => {
    const hr = await add(department, 'HR', 'green');

    expect(await change(department, hr.id, { color: 'purple' })).toMatchObject({
      status: 200,
      body: { name: 'HR', color: 'purple' },
    });
  });

  it('refuses a color outside the 12 with 400 and changes nothing', async () => {
    const hr = await add(department, 'HR', 'green');

    expect(await change(department, hr.id, { color: 'magenta' })).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'color' }] },
    });
    expect(await listed(department)).toMatchObject([{ name: 'HR', color: 'green' }]);
  });

  it("refuses a blank name with 'Option name can't be empty.'", async () => {
    const hr = await add(department, 'HR');

    expect(await change(department, hr.id, { name: '   ' })).toMatchObject({
      status: 400,
      body: { errors: [{ field: 'name', message: "Option name can't be empty." }] },
    });
  });

  it("refuses another option's name ignoring case with 409 option_name_taken carrying it, merging nothing", async () => {
    const finance = await add(department, 'Finance', 'blue');
    const legal = await add(department, 'Legal', 'red');

    const answered = await change(department, legal.id, { name: 'finance' });

    expect(answered).toEqual({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'option_name_taken',
        detail: "An option named 'Finance' already exists.",
        option: { ...finance, documentCount: 0 },
      },
    });
    expect((await listed(department))?.map((option) => option.name)).toEqual(['Finance', 'Legal']);
  });

  it('lets an option change only the case of its own name', async () => {
    const hr = await add(department, 'Hr');

    expect(await change(department, hr.id, { name: 'HR' })).toMatchObject({
      status: 200,
      body: { name: 'HR' },
    });
  });

  describe('moving', () => {
    let ids: Record<string, string>;
    const names = async () => (await listed(department))?.map((option) => option.name);

    beforeEach(async () => {
      ids = {};
      for (const name of ['Finance', 'Legal', 'HR', 'Sales']) {
        ids[name] = (await add(department, name)).id;
      }
    });

    it('puts the option directly above `before`', async () => {
      const answered = await change(department, String(ids.Sales), { before: ids.Legal });

      expect(answered).toMatchObject({ status: 200, body: { name: 'Sales' } });
      expect(await names()).toEqual(['Finance', 'Sales', 'Legal', 'HR']);
    });

    it('puts the option at the bottom with `before: null`', async () => {
      await change(department, String(ids.Finance), { before: null });

      expect(await names()).toEqual(['Legal', 'HR', 'Sales', 'Finance']);
    });

    it('moves down too, above the option `before` names', async () => {
      await change(department, String(ids.Finance), { before: ids.Sales });

      expect(await names()).toEqual(['Legal', 'HR', 'Finance', 'Sales']);
    });

    it.each(['not-a-uuid', '00000000-0000-7000-8000-000000000000'])(
      'answers 404 option_not_found for the `before` %s and moves nothing',
      async (before) => {
        expect(await change(department, String(ids.Sales), { before })).toMatchObject({
          status: 404,
          body: { code: 'option_not_found' },
        });
        expect(await names()).toEqual(['Finance', 'Legal', 'HR', 'Sales']);
      },
    );

    it("answers 404 option_not_found for another field's option as `before`", async () => {
      const regions = await calls.addField('Regions', 'multi_select');
      const eu = await add(regions, 'EU');

      expect(await change(department, String(ids.Sales), { before: eu.id })).toMatchObject({
        status: 404,
        body: { code: 'option_not_found' },
      });
    });
  });

  it.each(['not-a-uuid', '00000000-0000-7000-8000-000000000000'])(
    'answers 404 option_not_found for the option id %s',
    async (id) => {
      expect(await change(department, id, { name: 'People' })).toMatchObject({
        status: 404,
        body: { code: 'option_not_found', detail: 'This option does not exist in this field.' },
      });
    },
  );

  it("answers 404 option_not_found for another field's option", async () => {
    const regions = await calls.addField('Regions', 'multi_select');
    const eu = await add(regions, 'EU');

    expect(await change(department, eu.id, { name: 'Europe' })).toMatchObject({
      status: 404,
      body: { code: 'option_not_found' },
    });
    expect(await listed(regions)).toMatchObject([{ name: 'EU' }]);
  });

  it.each(['text', 'number'])('refuses a change on a %s field with 400', async (type) => {
    const invoice = await calls.addField('Invoice', type);
    const hr = await add(department, 'HR');

    expect(await change(invoice, hr.id, { name: 'People' })).toMatchObject({
      status: 400,
      body: { code: 'field_has_no_options' },
    });
  });

  it.each(['not-a-uuid', '00000000-0000-7000-8000-000000000000'])(
    'answers 404 field_not_found for the field id %s',
    async (id) => {
      const hr = await add(department, 'HR');

      expect(await change(id, hr.id, { name: 'People' })).toMatchObject({
        status: 404,
        body: { code: 'field_not_found' },
      });
    },
  );

  describe("with another organization's field and option", () => {
    let otherField: string;
    let otherOption: string;

    beforeEach(async () => {
      const other = await addOtherOrganization(harness.databaseUrl);
      const [field] = await harness.sql(
        `insert into fields (organization_id, name, type, position, created_by)
         values ($1, 'Department', 'select', 1, $2) returning id::text`,
        [other.organizationId, other.userId],
      );
      otherField = String(field?.id);
      const [option] = await harness.sql(
        `insert into field_options (field_id, name, color, position)
         values ($1, 'Finance', 'red', 1) returning id::text`,
        [otherField],
      );
      otherOption = String(option?.id);
    });

    const otherNames = async () =>
      (await harness.sql('select name from field_options where field_id = $1', [otherField])).map(
        (row) => row.name,
      );

    it('answers 404 field_not_found for their field and changes nothing', async () => {
      expect(await change(otherField, otherOption, { name: 'Legal' })).toMatchObject({
        status: 404,
        body: { code: 'field_not_found' },
      });
      expect(await otherNames()).toEqual(['Finance']);
    });

    it('answers 404 option_not_found for their option, in the address or as `before`', async () => {
      const hr = await add(department, 'HR');

      expect(await change(department, otherOption, { name: 'Legal' })).toMatchObject({
        status: 404,
        body: { code: 'option_not_found' },
      });
      expect(await change(department, hr.id, { before: otherOption })).toMatchObject({
        status: 404,
        body: { code: 'option_not_found' },
      });
      expect(await otherNames()).toEqual(['Finance']);
    });
  });

  describe('recording', () => {
    /** The option.edited entries, newest first, without the activity. */
    async function edits() {
      return (await recordedEntries(harness.url, harness.cookie))
        .filter((entry) => entry.activity === 'option.edited')
        .map(({ subject, details }) => ({ subject, details }));
    }

    it('records the field and the old and new name, color and place', async () => {
      const finance = await add(department, 'Finance', 'blue');
      await add(department, 'Legal');
      const hr = await add(department, 'HR');

      await change(department, hr.id, { name: 'People', color: 'pink', before: finance.id });
      await change(department, hr.id, { name: 'PEOPLE' });

      expect(await edits()).toEqual([
        {
          subject: { kind: 'option', id: hr.id, name: 'PEOPLE' },
          details: { field: 'Department', name: { from: 'People', to: 'PEOPLE' } },
        },
        {
          subject: { kind: 'option', id: hr.id, name: 'People' },
          details: {
            field: 'Department',
            name: { from: 'HR', to: 'People' },
            color: { from: 'gray', to: 'pink' },
            place: { from: 3, to: 1 },
          },
        },
      ]);
    });

    it('records nothing for a save that changes nothing, or one refused', async () => {
      const finance = await add(department, 'Finance', 'blue');
      const legal = await add(department, 'Legal');

      await change(department, finance.id, {});
      await change(department, finance.id, { name: 'Finance', color: 'blue' });
      await change(department, finance.id, { before: legal.id });
      await change(department, legal.id, { before: null });
      await change(department, legal.id, { name: 'finance' });
      await change(department, legal.id, { color: 'black' });

      expect(await edits()).toEqual([]);
    });
  });
});
