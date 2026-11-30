import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { putInTrash } from '../testing/documents.js';
import { fieldQuery, filterCalls, type FilteredPage, idsOf } from '../testing/field-filter.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/documents?field= on link and yes/no values', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof filterCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = filterCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  const list = (...conditions: string[]) => calls.list(fieldQuery(...conditions));

  /** The `400` refusing the filter, with this message on `field`. */
  const refusedOnField = (page: FilteredPage, message: string) => {
    expect(page.status).toBe(400);
    expect(page.body.code).toBe('validation_failed');
    expect(page.body.errors).toEqual([{ field: 'field', message }]);
  };

  it('finds a link by its whole address with is, written as it is saved, and by any part with contains, ignoring case', async () => {
    const site = await calls.addField('Website', 'link');
    const acme = await calls.addValued({ [site]: 'https://Acme.com/Docs' }, '2026-10-03T09:00:00Z');
    const munchen = await calls.addValued(
      { [site]: 'https://münchen.de/a_b?q=50%25' },
      '2026-10-02T09:00:00Z',
    );
    await calls.addValued({ [site]: 'https://globex.com' }, '2026-10-01T09:00:00Z');

    expect(idsOf(await list(`${site}:is:  HTTPS://acme.com/docs `))).toEqual([acme]);
    expect(idsOf(await list(`${site}:is:acme.com/docs`))).toEqual([acme]);
    expect(idsOf(await list(`${site}:is:acme`))).toEqual([]);
    expect(idsOf(await list(`${site}:contains:ACME`))).toEqual([acme]);
    expect(idsOf(await list(`${site}:contains:https:`))).toHaveLength(3);
    expect(idsOf(await list(`${site}:contains:MÜNCHEN`))).toEqual([munchen]);
    expect(idsOf(await list(`${site}:contains:munchen`))).toEqual([]);
    expect(idsOf(await list(`${site}:contains:a_b?q=50%`))).toEqual([munchen]);
    expect(idsOf(await list(`${site}:contains:c_m`))).toEqual([]);
  });

  it('finds yes with is:yes, a stored no only with is:no, and not set with empty', async () => {
    const paid = await calls.addField('Paid', 'yes_no');
    const yes = await calls.addValued({ [paid]: true }, '2026-10-03T09:00:00Z');
    const no = await calls.addValued({ [paid]: false }, '2026-10-02T09:00:00Z');
    const notSet = await calls.addValued({}, '2026-10-01T09:00:00Z');

    expect(idsOf(await list(`${paid}:is:yes`))).toEqual([yes]);
    expect(idsOf(await list(`${paid}:is: No `))).toEqual([no]);
    expect(idsOf(await list(`${paid}:empty`))).toEqual([notSet]);
    expect(idsOf(await list(`${paid}:filled`))).toEqual([yes, no]);
  });

  it('finds documents with no link by empty and with one by filled, never from the trash', async () => {
    const site = await calls.addField('Website', 'link');
    const linked = await calls.addValued({ [site]: 'acme.com' }, '2026-10-03T09:00:00Z');
    const waiting = await calls.addValued({}, '2026-10-02T09:00:00Z');
    const trashed = await calls.addValued({ [site]: 'acme.com' }, '2026-10-01T09:00:00Z');
    const trashedEmpty = await calls.addValued({}, '2026-10-01T08:00:00Z');
    await putInTrash(
      harness.databaseUrl,
      [trashed, trashedEmpty],
      harness.owner,
      '2026-10-04T09:00:00Z',
    );

    expect(idsOf(await list(`${site}:filled`))).toEqual([linked]);
    expect(idsOf(await list(`${site}:empty`))).toEqual([waiting]);
    expect(idsOf(await list(`${site}:contains:acme`))).toEqual([linked]);
    expect(idsOf(await list(`${site}:is:ACME.com`))).toEqual([linked]);
    expect(idsOf(await list(`${site}:contains:https://acme.com`))).toEqual([linked]);
    expect(idsOf(await list(`${site}:contains:acme.com/`))).toEqual([]);
  });

  it('refuses a condition or value a link or yes/no field does not take', async () => {
    const site = await calls.addField('Website', 'link');
    const paid = await calls.addField('Paid', 'yes_no');
    const cases: [string, string][] = [
      [`${paid}:is:maybe`, 'Paid: Choose yes or no.'],
      [`${paid}:is:true`, 'Paid: Choose yes or no.'],
      [`${paid}:is:`, 'Paid: Choose yes or no.'],
      [`${paid}:lt:1`, `Paid: A yes/no field doesn't offer "lt".`],
      [`${paid}:contains:y`, `Paid: A yes/no field doesn't offer "contains".`],
      [`${paid}:empty:yes`, 'Paid: "empty" takes no value.'],
      [`${site}:on:2026-10-31`, `Website: A link field doesn't offer "on".`],
      [`${site}:contains:  `, 'Website: Needs a value.'],
      [`${site}:is:${'a'.repeat(2001)}`, 'Website: Must be at most 2,000 characters.'],
    ];

    for (const [condition, message] of cases) {
      refusedOnField(await list(condition), message);
    }
  });
});
