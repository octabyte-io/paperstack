import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments } from '../testing/documents.js';
import { addFields, addOptions } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('the field value tables', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let documentId: string;
  let fieldId: string;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
    [documentId = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await addFields(harness.databaseUrl, harness.owner, 1);
    const [field] = await harness.sql('select id::text from fields');
    fieldId = String(field?.id);
  });

  afterAll(async () => {
    await harness.stop();
  });

  const insert = (table: 'text' | 'number' | 'date_time', value: string) =>
    harness.sql(
      `insert into document_${table}_values (document_id, field_id, value) values ($1, $2, $3)`,
      [documentId, fieldId, value],
    );

  const values = async () => [
    ...(await harness.sql('select value from document_text_values')),
    ...(await harness.sql('select value::text from document_number_values')),
    ...(await harness.sql('select value::text from document_date_time_values')),
  ];

  it('keeps a number with the decimals it was saved with', async () => {
    await insert('number', '1234.50');

    expect(await values()).toEqual([{ value: '1234.50' }]);
  });

  it.each([
    ['an empty text value', 'text', ''],
    ['a 256-character text value', 'text', 'a'.repeat(256)],
    ['a number past the largest', 'number', '100000000000'],
    ['a number past the smallest', 'number', '-100000000000'],
    ['a moment with seconds', 'date_time', '2026-03-12T09:30:15Z'],
    ['a moment with seconds in an odd offset', 'date_time', '2026-03-12T09:30:00+00:00:30'],
    ['a moment before the year 1000', 'date_time', '0999-12-31T23:59:00Z'],
  ] as const)('refuses %s', async (_, table, value) => {
    await expect(insert(table, value)).rejects.toThrow(/violates check constraint/);
  });

  it('accepts the largest and smallest numbers and 255 characters of text', async () => {
    await insert('number', '99999999999.9999');
    await harness.sql('delete from document_number_values');
    await insert('number', '-99999999999.9999');
    await insert('text', 'é'.repeat(255));
    await insert('date_time', '9999-12-31T23:59:00Z');

    expect(await values()).toHaveLength(3);
  });

  it('refuses a second value for the same field on the same document', async () => {
    await insert('text', 'INV-0042');

    await expect(insert('text', 'INV-0043')).rejects.toThrow(/document_text_values_pkey/);
  });

  it('removes the values with their field, or with their document deleted for good', async () => {
    await insert('text', 'INV-0042');
    await harness.sql(
      "insert into fields (organization_id, name, type, position, created_by) select organization_id, 'Signed At', 'date_time', 2, created_by from fields",
    );
    const [signedAt] = await harness.sql("select id::text from fields where type = 'date_time'");
    await harness.sql(
      'insert into document_date_time_values (document_id, field_id, value) values ($1, $2, $3)',
      [documentId, String(signedAt?.id), '2026-03-12T09:30:00Z'],
    );
    await harness.sql('delete from fields');

    expect(await values()).toEqual([]);

    await addFields(harness.databaseUrl, harness.owner, 1);
    const [field] = await harness.sql('select id::text from fields');
    fieldId = String(field?.id);
    await insert('number', '3');
    await harness.sql('delete from document_versions');
    await harness.sql('delete from documents');

    expect(await values()).toEqual([]);
  });

  it('removes a chosen option with the option, the field, or the document deleted for good', async () => {
    await harness.sql("update fields set type = 'select'");
    await addOptions(harness.databaseUrl, fieldId, 2);
    const choose = () =>
      harness.sql(
        `insert into document_select_values (document_id, field_id, option_id)
         select $1, $2, id from field_options`,
        [documentId, fieldId],
      );
    const chosen = () => harness.sql('select option_id from document_select_values');
    await choose();

    await harness.sql("delete from field_options where name = 'Option 1'");
    expect(await chosen()).toHaveLength(1);

    await harness.sql('delete from document_versions');
    await harness.sql('delete from documents');
    expect(await chosen()).toEqual([]);

    [documentId = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await choose();
    await harness.sql('delete from fields');
    expect(await chosen()).toEqual([]);
  });
});
