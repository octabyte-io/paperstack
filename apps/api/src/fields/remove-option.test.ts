import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization, putInTrash } from '../testing/documents.js';
import { recordedEntries } from '../testing/audit.js';
import { valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('DELETE /api/v1/fields/:id/options/:optionId', () => {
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

  /** Removes option `optionId` of field `fieldId` as the signed-in owner. */
  async function remove(fieldId: string, optionId: string) {
    const response = await fetch(`${harness.url}/api/v1/fields/${fieldId}/options/${optionId}`, {
      method: 'DELETE',
      headers: { cookie: harness.cookie },
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text ? (JSON.parse(text) as Record<string, unknown>) : undefined,
    };
  }

  /** The field as `GET /api/v1/fields` lists it. */
  async function listed(fieldId: string) {
    const response = await fetch(`${harness.url}/api/v1/fields`, {
      headers: { cookie: harness.cookie },
    });
    const list = (await response.json()) as {
      items: { id: string; options?: { id: string; name: string; documentCount: number }[] }[];
    };
    return list.items.find((field) => field.id === fieldId);
  }

  /** Each document's updated time, straight from the database. */
  async function updatedTimes(ids: readonly string[]) {
    const rows = await harness.sql(
      'select id::text, updated_at::text from documents where id = any($1::uuid[]) order by id',
      [ids],
    );
    return rows.map((row) => `${String(row.id)} ${String(row.updated_at)}`);
  }

  const optionNotFound = {
    status: 404,
    body: expect.objectContaining({
      code: 'option_not_found',
      detail: 'This option does not exist in this field.',
    }) as unknown,
  };

  describe('an option documents have', () => {
    let hr: string;
    let finance: string;
    let regions: string;
    let regionsHr: string;
    let eu: string;
    /** A document with HR as its Department. */
    let first: string;
    /** A document with HR and EU as its Regions. */
    let second: string;
    /** A document in the trash with HR as its Department. */
    let trashed: string;

    beforeEach(async () => {
      finance = await calls.addOption(department, 'Finance');
      hr = await calls.addOption(department, 'HR');
      regions = await calls.addField('Regions', 'multi_select');
      eu = await calls.addOption(regions, 'EU');
      regionsHr = await calls.addOption(regions, 'HR');
      [first = '', second = '', trashed = ''] = await addDocuments(
        harness.databaseUrl,
        harness.owner,
        3,
      );
      await calls.set(first, department, hr);
      await calls.tick('PUT', second, regions, eu);
      await calls.tick('PUT', second, regions, regionsHr);
      await calls.set(trashed, department, hr);
      await putInTrash(harness.databaseUrl, [trashed], harness.owner, '2026-03-01T10:00:00Z');
    });

    it('counts the documents that have it, leaving out the trash', async () => {
      expect((await listed(department))?.options).toEqual([
        { id: finance, name: 'Finance', color: expect.any(String) as unknown, documentCount: 0 },
        { id: hr, name: 'HR', color: expect.any(String) as unknown, documentCount: 1 },
      ]);
      expect((await listed(regions))?.options?.map((option) => option.documentCount)).toEqual([
        1, 1,
      ]);
    });

    it('clears it from every document, the trash included, keeping their updated times', async () => {
      const before = await updatedTimes([first, second, trashed]);
      const eventsBefore = await harness.sql('select id from events order by id');

      expect(await remove(department, hr)).toEqual({ status: 204, body: undefined });
      expect(await remove(regions, regionsHr)).toEqual({ status: 204, body: undefined });

      // One click never floods the line: each remove sends its own option.deleted and no
      // per-document events.
      expect(
        await harness.sql('select name from events where not (id = any($1::uuid[]))', [
          eventsBefore.map(({ id }) => String(id)),
        ]),
      ).toEqual([{ name: 'option.deleted' }, { name: 'option.deleted' }]);
      expect((await calls.view(first)).body.values).toEqual([]);
      expect((await calls.view(second)).body.values).toEqual([{ fieldId: regions, value: [eu] }]);
      expect(await updatedTimes([first, second, trashed])).toEqual(before);
      const restored = await fetch(`${harness.url}/api/v1/trash/${trashed}/restore`, {
        method: 'POST',
        headers: { cookie: harness.cookie },
      });
      expect(restored.status).toBe(204);
      expect((await calls.view(trashed)).body.values).toEqual([]);
      expect((await listed(department))?.options?.map((option) => option.name)).toEqual([
        'Finance',
      ]);
    });

    it('answers 404 option_not_found to a second remove, and to choosing it afterwards', async () => {
      await remove(department, hr);
      await remove(regions, regionsHr);

      expect(await remove(department, hr)).toMatchObject(optionNotFound);
      expect(await calls.set(first, department, hr)).toMatchObject(optionNotFound);
      expect(await calls.tick('PUT', second, regions, regionsHr)).toMatchObject(optionNotFound);
      expect(await calls.tick('DELETE', second, regions, regionsHr)).toMatchObject(optionNotFound);
    });
  });

  it('removes an unused option the same way, and the last one leaves `options: []`', async () => {
    const legal = await calls.addOption(department, 'Legal');

    expect(await remove(department, legal)).toEqual({ status: 204, body: undefined });
    expect(await listed(department)).toMatchObject({ name: 'Department', options: [] });
  });

  it('records option.deleted with its field, name and color, once', async () => {
    const legal = await calls.addOption(department, 'Legal');
    const [stored] = await harness.sql('select color from field_options where id = $1', [legal]);

    await remove(department, legal);
    await remove(department, legal);

    expect((await recordedEntries(harness.url, harness.cookie)).slice(0, 2)).toEqual([
      {
        activity: 'option.deleted',
        subject: { kind: 'option', id: legal, name: 'Legal' },
        details: { field: 'Department', color: stored?.color },
      },
      expect.objectContaining({ activity: 'option.created' }),
    ]);
  });

  it.each(['not-a-uuid', '00000000-0000-7000-8000-000000000000'])(
    'answers 404 option_not_found for the option id %s',
    async (id) => {
      expect(await remove(department, id)).toMatchObject(optionNotFound);
    },
  );

  it("answers 404 option_not_found for another field's option and removes nothing", async () => {
    const regions = await calls.addField('Regions', 'multi_select');
    const eu = await calls.addOption(regions, 'EU');

    expect(await remove(department, eu)).toMatchObject(optionNotFound);
    expect((await listed(regions))?.options).toMatchObject([{ id: eu }]);
  });

  it.each(['text', 'number'])('refuses a remove on a %s field with 400', async (type) => {
    const invoice = await calls.addField('Invoice', type);
    const hr = await calls.addOption(department, 'HR');

    expect(await remove(invoice, hr)).toMatchObject({
      status: 400,
      body: { code: 'field_has_no_options' },
    });
  });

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

    it('answers 404 field_not_found for their field and removes nothing', async () => {
      expect(await remove(otherField, otherOption)).toMatchObject({
        status: 404,
        body: { code: 'field_not_found' },
      });
      expect(await otherNames()).toEqual(['Finance']);
    });

    it('answers 404 option_not_found for their option on my field and removes nothing', async () => {
      expect(await remove(department, otherOption)).toMatchObject(optionNotFound);
      expect(await otherNames()).toEqual(['Finance']);
    });
  });
});
