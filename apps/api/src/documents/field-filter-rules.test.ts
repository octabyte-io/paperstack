import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, addOtherOrganization } from '../testing/documents.js';
import { fieldQuery, filterCalls, type FilteredPage, idsOf } from '../testing/field-filter.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('GET /api/v1/documents?field= rules: all of, caps, errors and paging', () => {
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

  /** Puts gray tags with these names straight into the database and answers their ids. */
  async function addTags(names: string[]): Promise<string[]> {
    const rows = await harness.sql(
      `insert into tags (organization_id, name, color, created_by)
       select $1, name, 'gray', $2 from unnest($3::text[]) with ordinality as t(name, n)
       order by n returning id::text`,
      [harness.owner.organizationId, harness.owner.userId, names],
    );
    return rows.map((row) => String(row.id));
  }

  /** `count` text fields named Field 1, Field 2…, each with the value `x` on one document. */
  async function fieldsOnOneDocument(count: number): Promise<{ ids: string[]; document: string }> {
    const ids: string[] = [];
    for (let n = 1; n <= count; n++) ids.push(await calls.addField(`Field ${String(n)}`, 'text'));
    const document = await calls.addValued(Object.fromEntries(ids.map((id) => [id, 'x'])));
    return { ids, document };
  }

  /** The `400` refusing the filter, with these messages on `field`. */
  const refusedOnField = (page: FilteredPage, ...messages: string[]) => {
    expect(page.status).toBe(400);
    expect(page.body.code).toBe('validation_failed');
    expect(page.body.errors).toEqual(messages.map((message) => ({ field: 'field', message })));
  };

  it('keeps only the documents meeting every condition, tag and folder at once', async () => {
    const vendor = await calls.addField('Vendor', 'text');
    const amount = await calls.addField('Amount', 'number');
    const [invoice = ''] = await addTags(['Invoice']);
    const [folder] = await harness.sql(
      `insert into folders (organization_id, name, created_by) values ($1, 'Invoices', $2)
       returning id::text`,
      [harness.owner.organizationId, harness.owner.userId],
    );
    const folderId = String(folder?.id);
    const matchInFolder = await calls.addValued({ [vendor]: 'Acme', [amount]: '50' }, '2026-10-05');
    const matchAtTop = await calls.addValued({ [vendor]: 'Acme', [amount]: '60' }, '2026-10-04');
    await calls.addValued({ [vendor]: 'Acme', [amount]: '500' }, '2026-10-03');
    await calls.addValued({ [vendor]: 'Globex', [amount]: '50' }, '2026-10-02');
    const untagged = await calls.addValued({ [vendor]: 'Acme', [amount]: '50' }, '2026-10-01');
    await harness.sql(
      `insert into document_tags (document_id, tag_id) select unnest($1::uuid[]), $2`,
      [[matchInFolder, matchAtTop], invoice],
    );
    await harness.sql(`update documents set folder_id = $1 where id = $2`, [
      folderId,
      matchInFolder,
    ]);
    const filter = fieldQuery(`${vendor}:is:acme`, `${amount}:lt:100`);

    expect(idsOf(await calls.list(filter))).toEqual([matchInFolder, matchAtTop, untagged]);
    expect(idsOf(await calls.list(`${filter}&tag=${invoice}`))).toEqual([
      matchInFolder,
      matchAtTop,
    ]);
    expect(idsOf(await calls.list(`${filter}&tag=${invoice}&folder=${folderId}`))).toEqual([
      matchInFolder,
    ]);
    expect(idsOf(await calls.list(`${filter}&tag=${invoice}&folder=top`))).toEqual([matchAtTop]);
  });

  it('takes 5 field conditions and refuses a 6th with 400 on field', async () => {
    const { ids, document } = await fieldsOnOneDocument(6);
    const conditions = ids.map((id) => `${id}:is:x`);

    expect(idsOf(await list(...conditions.slice(0, 5)))).toEqual([document]);
    refusedOnField(await list(...conditions), 'Send at most 5 field conditions.');
  });

  it('takes 10 tags and field conditions together, or 10 tags alone, but not 11', async () => {
    const { ids, document } = await fieldsOnOneDocument(5);
    const tagIds = await addTags(Array.from({ length: 10 }, (_, n) => `Tag ${String(n)}`));
    await harness.sql(
      `insert into document_tags (document_id, tag_id) select $1, unnest($2::uuid[])`,
      [document, tagIds],
    );
    const tags = (count: number) =>
      tagIds
        .slice(0, count)
        .map((id) => `&tag=${id}`)
        .join('');
    const conditions = ids.map((id) => `${id}:is:x`);

    expect(idsOf(await calls.list(`${fieldQuery(...conditions.slice(0, 4))}${tags(6)}`))).toEqual([
      document,
    ]);
    expect(idsOf(await calls.list(`?${tags(10).slice(1)}`))).toEqual([document]);
    refusedOnField(
      await calls.list(`${fieldQuery(...conditions)}${tags(6)}`),
      'Send at most 10 tags and field conditions together.',
    );
  });

  it('refuses each condition its field does not take with 400 on field, naming the field', async () => {
    const vendor = await calls.addField('Vendor', 'text');
    const amount = await calls.addField('Amount', 'number');
    const cases: [string, string][] = [
      [`${amount}:contains:5`, `Amount: A number field doesn't offer "contains".`],
      [`${vendor}:lt:5`, `Vendor: A text field doesn't offer "lt".`],
      [`${vendor}:any:5`, `Vendor: A text field doesn't offer "any".`],
      [`${amount}:is:12,5`, 'Amount: Must be a number.'],
      [`${amount}:gt:1.23456`, 'Amount: Use at most 4 decimal places.'],
      [`${amount}:between:5`, 'Amount: Give two numbers separated by a comma.'],
      [`${amount}:between:5000,1000`, 'Amount: Put the smaller number first.'],
      [`${amount}:between:abc,1000`, 'Amount: Must be a number.'],
      [`${amount}:between:,1000`, 'Amount: Needs a value.'],
      [`${vendor}:is`, 'Vendor: Needs a value.'],
      [`${vendor}:contains:   `, 'Vendor: Needs a value.'],
      [`${amount}:is:`, 'Amount: Needs a value.'],
      [`${vendor}:is:${'a'.repeat(256)}`, 'Vendor: Must be at most 255 characters.'],
      [`${vendor}:empty:Acme`, 'Vendor: "empty" takes no value.'],
    ];

    for (const [condition, message] of cases) {
      refusedOnField(await list(condition), message);
    }
    refusedOnField(
      await list(`${vendor}:is:a`, `${vendor.toUpperCase()}:contains:b`),
      'Vendor: Is in the filter twice; use "between" for a range.',
    );
  });

  it('refuses a condition that is not written as <fieldId>:<condition>:<value>', async () => {
    const vendor = await calls.addField('Vendor', 'text');

    for (const condition of [vendor, `${vendor}:matches:x`, '']) {
      const page = await list(condition);
      expect(page.status).toBe(400);
      expect(page.body.errors?.map((error) => error.field)).toEqual(['field']);
    }
  });

  it('answers 404 field_not_found naming every unknown, deleted, malformed or other organization’s field', async () => {
    const known = await calls.addField('Vendor', 'text');
    const deleted = await calls.addField('Old', 'text');
    await harness.sql(`delete from fields where id = $1`, [deleted]);
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs] = await harness.sql(
      `insert into fields (organization_id, name, type, position, created_by)
       values ($1, 'Vendor', 'text', 1, $2) returning id::text`,
      [other.organizationId, other.userId],
    );
    const unknown = '01900000-0000-7000-8000-000000000000';
    const bad = [unknown, deleted, 'not-a-field', String(theirs?.id)];

    const page = await list(`${known}:is:x`, ...bad.map((id) => `${id}:is:x`));

    expect(page.status).toBe(404);
    expect(page.body.code).toBe('field_not_found');
    expect(page.body.fieldIds).toEqual(bad);
  });

  it("never matches another organization's documents", async () => {
    const vendor = await calls.addField('Vendor', 'text');
    const other = await addOtherOrganization(harness.databaseUrl);
    const [theirs = ''] = await addDocuments(harness.databaseUrl, other, 1);
    await harness.sql(
      `insert into document_text_values (document_id, field_id, value) values ($1, $2, 'Acme')`,
      [theirs, vendor],
    );
    const ours = await calls.addValued({ [vendor]: 'Acme' });

    expect(idsOf(await list(`${vendor}:is:acme`))).toEqual([ours]);
  });

  it('pages through the matches newest first, each once', async () => {
    const vendor = await calls.addField('Vendor', 'text');
    const newest = await calls.addValued({ [vendor]: 'Acme' }, '2026-10-05T09:00:00Z');
    await calls.addValued({ [vendor]: 'Globex' }, '2026-10-04T09:00:00Z');
    const middle = await calls.addValued({ [vendor]: 'Acme' }, '2026-10-03T09:00:00Z');
    await calls.addValued({}, '2026-10-02T09:00:00Z');
    const oldest = await calls.addValued({ [vendor]: 'Acme' }, '2026-10-01T09:00:00Z');

    const seen: string[] = [];
    let cursor: string | null | undefined;
    do {
      const page = await calls.list(
        `${fieldQuery(`${vendor}:is:acme`)}&limit=1${cursor ? `&cursor=${cursor}` : ''}`,
      );
      expect(page.status).toBe(200);
      seen.push(...(idsOf(page) ?? []));
      cursor = page.body.nextCursor;
    } while (cursor);

    expect(seen).toEqual([newest, middle, oldest]);
  });

  it('carries on from a cursor given out under a different filter', async () => {
    const vendor = await calls.addField('Vendor', 'text');
    await calls.addValued({ [vendor]: 'Acme' }, '2026-10-04T09:00:00Z');
    const newerGlobex = await calls.addValued({ [vendor]: 'Globex' }, '2026-10-03T09:00:00Z');
    const olderGlobex = await calls.addValued({ [vendor]: 'Globex' }, '2026-10-02T09:00:00Z');
    await calls.addValued({ [vendor]: 'Acme' }, '2026-10-01T09:00:00Z');

    const first = await calls.list(`${fieldQuery(`${vendor}:is:acme`)}&limit=1`);
    const next = await calls.list(
      `${fieldQuery(`${vendor}:is:globex`)}&cursor=${String(first.body.nextCursor)}`,
    );

    expect(next.status).toBe(200);
    expect(idsOf(next)).toEqual([newerGlobex, olderGlobex]);
  });

  it('lets a Viewer filter by field', async () => {
    const vendor = await calls.addField('Vendor', 'text');
    const acme = await calls.addValued({ [vendor]: 'Acme' });
    const viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer');

    const page = await calls.list(
      fieldQuery(`${vendor}:is:acme`),
      await signIn(harness.url, viewer),
    );

    expect(page.status).toBe(200);
    expect(idsOf(page)).toEqual([acme]);
  });
  it("takes the viewer's time zone as tz, and refuses a zone it does not know on tz", async () => {
    const vendor = await calls.addField('Vendor', 'text');
    const acme = await calls.addValued({ [vendor]: 'Acme' });

    const zoned = await calls.list(`${fieldQuery(`${vendor}:is:Acme`)}&tz=Asia%2FKarachi`);
    expect(zoned.status).toBe(200);
    expect(idsOf(zoned)).toEqual([acme]);
    expect((await calls.list('?tz=Europe%2FBerlin')).status).toBe(200);

    const unknown = await calls.list('?tz=Nowhere%2FAtAll');
    expect(unknown.status).toBe(400);
    expect(unknown.body.errors).toEqual([
      { field: 'tz', message: 'Send a known IANA time zone, like Europe/Berlin.' },
    ]);
  });
});
