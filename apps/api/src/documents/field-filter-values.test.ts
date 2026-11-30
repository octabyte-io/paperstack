import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { putInTrash } from '../testing/documents.js';
import { fieldQuery, filterCalls, idsOf } from '../testing/field-filter.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/documents?field= on text and number values', () => {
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

  it('finds a text value by its whole value with is, ignoring case but keeping accents', async () => {
    const vendor = await calls.addField('Vendor', 'text');
    const muller = await calls.addValued({ [vendor]: 'Müller GmbH' }, '2026-10-03T09:00:00Z');
    await calls.addValued({ [vendor]: 'Muller GmbH Berlin' }, '2026-10-02T09:00:00Z');
    await calls.addValued({}, '2026-10-01T09:00:00Z');

    const page = await list(`${vendor}:is:  müller gmbh `);
    expect(page.status).toBe(200);
    expect(idsOf(page)).toEqual([muller]);
    expect(idsOf(await list(`${vendor}:is:MÜLLER GMBH`))).toEqual([muller]);
    expect(idsOf(await list(`${vendor}:is:Muller GmbH`))).toEqual([]);
  });

  it('finds a text value containing the filter anywhere, ignoring case', async () => {
    const vendor = await calls.addField('Vendor', 'text');
    const acme = await calls.addValued({ [vendor]: 'The ACME Company' }, '2026-10-03T09:00:00Z');
    const acmeLtd = await calls.addValued({ [vendor]: 'acme ltd' }, '2026-10-02T09:00:00Z');
    await calls.addValued({ [vendor]: 'Globex' }, '2026-10-01T09:00:00Z');

    expect(idsOf(await list(`${vendor}:contains:Acme`))).toEqual([acme, acmeLtd]);
    expect(idsOf(await list(`${vendor}:contains:company`))).toEqual([acme]);
  });

  it('reads everything after the second colon as the value, and matches % and _ literally', async () => {
    const reference = await calls.addField('Reference', 'text');
    const colons = await calls.addValued(
      { [reference]: 'INV:2026:07, final' },
      '2026-10-03T09:00:00Z',
    );
    const percent = await calls.addValued({ [reference]: '50% off_now' }, '2026-10-02T09:00:00Z');
    await calls.addValued({ [reference]: '50 cents offXnow' }, '2026-10-01T09:00:00Z');

    expect(idsOf(await list(`${reference}:is:inv:2026:07, final`))).toEqual([colons]);
    expect(idsOf(await list(`${reference}:contains:2026:07,`))).toEqual([colons]);
    expect(idsOf(await list(`${reference}:contains:50%`))).toEqual([percent]);
    expect(idsOf(await list(`${reference}:contains:f_n`))).toEqual([percent]);
    expect(idsOf(await list(`${reference}:contains:%`))).toEqual([percent]);
  });

  it('compares numbers as exact decimals: 1234.5 finds a stored 1234.50', async () => {
    const amount = await calls.addField('Amount', 'number');
    const stored = await calls.addValued({ [amount]: '1234.50' }, '2026-10-02T09:00:00Z');
    await calls.addValued({ [amount]: '1234.51' }, '2026-10-01T09:00:00Z');

    expect(idsOf(await list(`${amount}:is:1234.5`))).toEqual([stored]);
    expect(idsOf(await list(`${amount}:is:01234.5000`))).toEqual([stored]);
  });

  it('leaves the value out of lt and gt, and keeps both ends of between', async () => {
    const amount = await calls.addField('Amount', 'number');
    const small = await calls.addValued({ [amount]: '999' }, '2026-10-03T09:00:00Z');
    const middle = await calls.addValued({ [amount]: '1000' }, '2026-10-02T09:00:00Z');
    const large = await calls.addValued({ [amount]: '5000' }, '2026-10-01T09:00:00Z');

    expect(idsOf(await list(`${amount}:between:1000,5000`))).toEqual([middle, large]);
    expect(idsOf(await list(`${amount}:between:1000,1000`))).toEqual([middle]);
    expect(idsOf(await list(`${amount}:gt:1000`))).toEqual([large]);
    expect(idsOf(await list(`${amount}:lt:1000`))).toEqual([small]);
    expect(idsOf(await list(`${amount}:lt:-5`))).toEqual([]);
  });

  it('finds documents with no value by empty and with one by filled, for text and number', async () => {
    const vendor = await calls.addField('Vendor', 'text');
    const amount = await calls.addField('Amount', 'number');
    const both = await calls.addValued(
      { [vendor]: 'Acme', [amount]: '10' },
      '2026-10-03T09:00:00Z',
    );
    const vendorOnly = await calls.addValued({ [vendor]: 'Acme' }, '2026-10-02T09:00:00Z');
    const neither = await calls.addValued({}, '2026-10-01T09:00:00Z');

    expect(idsOf(await list(`${vendor}:empty`))).toEqual([neither]);
    expect(idsOf(await list(`${vendor}:filled`))).toEqual([both, vendorOnly]);
    expect(idsOf(await list(`${amount}:empty`))).toEqual([vendorOnly, neither]);
    expect(idsOf(await list(`${amount}:filled:`))).toEqual([both]);
  });

  it('finds documents with no users in a user field by empty and with some by filled', async () => {
    const reviewer = await calls.addField('Reviewer', 'user');
    const reviewed = await calls.addValued({}, '2026-10-02T09:00:00Z');
    const waiting = await calls.addValued({}, '2026-10-01T09:00:00Z');
    await harness.sql(
      `insert into document_user_values (document_id, field_id, user_id, position)
       values ($1, $2, $3, 1)`,
      [reviewed, reviewer, harness.owner.userId],
    );

    expect(idsOf(await list(`${reviewer}:filled`))).toEqual([reviewed]);
    expect(idsOf(await list(`${reviewer}:empty`))).toEqual([waiting]);
  });

  it('never lists trashed documents', async () => {
    const vendor = await calls.addField('Vendor', 'text');
    const kept = await calls.addValued({ [vendor]: 'Acme' }, '2026-10-02T09:00:00Z');
    const trashed = await calls.addValued({ [vendor]: 'Acme' }, '2026-10-01T09:00:00Z');
    const empty = await calls.addValued({}, '2026-10-01T08:00:00Z');
    await putInTrash(harness.databaseUrl, [trashed, empty], harness.owner, '2026-10-03T09:00:00Z');

    expect(idsOf(await list(`${vendor}:is:acme`))).toEqual([kept]);
    expect(idsOf(await list(`${vendor}:filled`))).toEqual([kept]);
    expect(idsOf(await list(`${vendor}:empty`))).toEqual([]);
  });
});
