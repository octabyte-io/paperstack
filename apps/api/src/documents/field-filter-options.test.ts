import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addOtherOrganization, putInTrash } from '../testing/documents.js';
import { fieldQuery, filterCalls, type FilteredPage, idsOf } from '../testing/field-filter.js';
import { valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/documents?field= on select and multi-select values', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof filterCalls>;
  let values: ReturnType<typeof valueCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = filterCalls(harness);
    values = valueCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  const list = (...conditions: string[]) => calls.list(fieldQuery(...conditions));

  /** The `400` refusing the filter, with these messages on `field`. */
  const refusedOnField = (page: FilteredPage, ...messages: string[]) => {
    expect(page.status).toBe(400);
    expect(page.body.code).toBe('validation_failed');
    expect(page.body.errors).toEqual(messages.map((message) => ({ field: 'field', message })));
  };

  /** A multi-select field named Regions with the options EU, US and APAC. */
  async function regions() {
    const field = await calls.addField('Regions', 'multi_select');
    const eu = await values.addOption(field, 'EU');
    const us = await values.addOption(field, 'US');
    const apac = await values.addOption(field, 'APAC');
    return { field, eu, us, apac };
  }

  /**
   * Adds one of the owner's documents at `createdAt` with these values (as `addValued`), ticking
   * the multi-select field `field`'s options `picks` one at a time, and answers its id.
   */
  async function addPicked(
    field: string,
    picks: string[],
    createdAt: string,
    others: Record<string, unknown> = {},
  ): Promise<string> {
    const id = await calls.addValued(others, createdAt);
    for (const pick of picks) {
      const answer = await values.tick('PUT', id, field, pick);
      if (answer.status !== 200) throw new Error(`Ticking answered ${String(answer.status)}`);
    }
    return id;
  }

  /** A select field named Department with the options Finance, Legal and Sales. */
  async function department() {
    const field = await calls.addField('Department', 'select');
    const finance = await values.addOption(field, 'Finance');
    const legal = await values.addOption(field, 'Legal');
    const sales = await values.addOption(field, 'Sales');
    return { field, finance, legal, sales };
  }

  it('finds a select field holding any of the options named, by one or by two', async () => {
    const { field, finance, legal, sales } = await department();
    const inFinance = await calls.addValued({ [field]: finance }, '2026-10-03T09:00:00Z');
    const inLegal = await calls.addValued({ [field]: legal }, '2026-10-02T09:00:00Z');
    await calls.addValued({ [field]: sales }, '2026-10-01T09:00:00Z');
    await calls.addValued({}, '2026-09-30T09:00:00Z');

    const page = await list(`${field}:any:${finance}`);
    expect(page.status).toBe(200);
    expect(idsOf(page)).toEqual([inFinance]);
    expect(idsOf(await list(`${field}:any:${finance}, ${legal.toUpperCase()}`))).toEqual([
      inFinance,
      inLegal,
    ]);
  });

  it('finds a multi-select field holding any of the options named, or all of them', async () => {
    const { field, eu, us, apac } = await regions();
    const both = await addPicked(field, [apac, us, eu], '2026-10-03T09:00:00Z');
    const euOnly = await addPicked(field, [eu], '2026-10-02T09:00:00Z');
    const usOnly = await addPicked(field, [apac, us], '2026-10-01T09:00:00Z');
    await addPicked(field, [apac], '2026-09-30T09:00:00Z');
    await calls.addValued({}, '2026-09-29T09:00:00Z');
    const euAndUs = `${eu},${us}`;

    expect(idsOf(await list(`${field}:any:${euAndUs}`))).toEqual([both, euOnly, usOnly]);
    expect(idsOf(await list(`${field}:all:${euAndUs}`))).toEqual([both]);
    expect(idsOf(await list(`${field}:all:${us}`))).toEqual([both, usOnly]);
  });

  it('finds documents with no option by empty and with some by filled, never from the trash', async () => {
    const dept = await department();
    const region = await regions();
    const picks = [region.eu, region.us];
    const chosen = await addPicked(region.field, picks, '2026-10-03T09:00:00Z', {
      [dept.field]: dept.legal,
    });
    const waiting = await calls.addValued({}, '2026-10-02T09:00:00Z');
    const trashed = await addPicked(region.field, picks, '2026-10-01T09:00:00Z', {
      [dept.field]: dept.legal,
    });
    const trashedEmpty = await calls.addValued({}, '2026-09-30T09:00:00Z');
    await putInTrash(harness.databaseUrl, [trashed, trashedEmpty], harness.owner, '2026-10-04');

    for (const field of [dept.field, region.field]) {
      expect(idsOf(await list(`${field}:filled`))).toEqual([chosen]);
      expect(idsOf(await list(`${field}:empty`))).toEqual([waiting]);
    }
    expect(idsOf(await list(`${dept.field}:any:${dept.legal}`))).toEqual([chosen]);
    expect(idsOf(await list(`${region.field}:any:${region.eu}`))).toEqual([chosen]);
    expect(idsOf(await list(`${region.field}:all:${region.eu},${region.us}`))).toEqual([chosen]);
  });

  it("answers 404 option_not_found naming every unknown, removed, malformed, other field's or other organization's option", async () => {
    const dept = await department();
    const region = await regions();
    const removed = await values.addOption(dept.field, 'Old');
    await fetch(`${harness.url}/api/v1/fields/${dept.field}/options/${removed}`, {
      method: 'DELETE',
      headers: { cookie: harness.cookie },
    });
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs] = await harness.sql(
      `with field as (insert into fields (organization_id, name, type, position, created_by)
                      values ($1, 'Their Department', 'select', 1, $2) returning id)
       insert into field_options (field_id, name, color, position)
       select id, 'Finance', 'gray', 1 from field returning id::text`,
      [other.organizationId, other.userId],
    );
    const unknown = crypto.randomUUID();

    const page = await list(
      `${dept.field}:any:${dept.finance},not-an-id,${unknown.toUpperCase()},${removed}`,
      `${region.field}:all:${region.eu},${dept.legal},${String(theirs?.id)},${unknown}`,
    );
    expect(page.status).toBe(404);
    expect(page.body.code).toBe('option_not_found');
    expect(page.body.optionIds).toEqual([
      'not-an-id',
      unknown,
      removed,
      dept.legal,
      String(theirs?.id),
    ]);
  });

  it('answers a bad field id and a bad option id together with one 404 of one kind', async () => {
    const dept = await department();
    const unknownField = crypto.randomUUID();

    const page = await list(`${dept.field}:any:${crypto.randomUUID()}`, `${unknownField}:empty`);
    expect(page.status).toBe(404);
    expect(page.body.code).toBe('field_not_found');
    expect(page.body.fieldIds).toEqual([unknownField]);
    expect(page.body.optionIds).toBeUndefined();
  });

  it('refuses all on a select field, no option, and the same option twice with 400 on field', async () => {
    const dept = await department();
    const region = await regions();
    const cases: [string, string][] = [
      [`${dept.field}:all:${dept.finance}`, `Department: A select field doesn't offer "all".`],
      [`${dept.field}:any`, 'Department: Needs a value.'],
      [`${region.field}:all: , `, 'Regions: Needs a value.'],
      [
        `${region.field}:any:${region.eu},,${region.us}`,
        'Regions: Leave no empty place between commas.',
      ],
      [
        `${region.field}:all:${region.eu},${region.eu.toUpperCase()}`,
        'Regions: The same option is in the list twice.',
      ],
      [
        `${dept.field}:any:${dept.legal},${dept.legal}`,
        'Department: The same option is in the list twice.',
      ],
      [`${dept.field}:empty:${dept.legal}`, 'Department: "empty" takes no value.'],
    ];

    for (const [condition, message] of cases) {
      refusedOnField(await list(condition), message);
    }
  });
});
