import { realPdf } from '@paperstack/config/test-files';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments } from '../testing/documents.js';
import { valueCalls } from '../testing/fields.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

describe("a document's values on every document answer", () => {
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

  /** Calls the api as the owner and answers the status and JSON body (or `null` when none). */
  async function call(method: string, path: string, body?: unknown) {
    const response = await fetch(`${harness.url}/api/v1${path}`, {
      method,
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as unknown };
  }

  /** The organization's fields, by name. */
  async function fieldList() {
    const answer = await call('GET', '/fields');
    return (answer.body as { items: { name: string; documentCount: number }[] }).items;
  }

  /**
   * One document with Amount (a number), Invoice Number and Vendor (made in that order) and values
   * for Vendor and Amount, set in that order. Answers the document and its expected values.
   */
  async function filledIn() {
    const amount = await calls.addField('Amount', 'number');
    await calls.addField('Invoice Number', 'text');
    const vendor = await calls.addField('Vendor', 'text');
    const [id = ''] = await addDocuments(harness.databaseUrl, harness.owner, 1);
    await calls.set(id, vendor, 'Acme Supplies');
    await harness.sql(
      'insert into document_number_values (document_id, field_id, value) values ($1, $2, $3)',
      [id, amount, '1234.50'],
    );
    const values = [
      { fieldId: amount, value: '1234.50' },
      { fieldId: vendor, value: 'Acme Supplies' },
    ];
    return { id, values };
  }

  it('carries only the filled fields in field order, on one document and the list rows', async () => {
    const { id, values } = await filledIn();
    await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-01T00:00:00Z');

    const one = await calls.view(id);
    const list = await call('GET', '/documents');

    expect(one.body).toMatchObject({ values });
    expect(list.body).toMatchObject({ items: [{ id, values }, { values: [] }] });
  });

  it('answers values on PATCH and on adding and removing tags, one at a time and in bulk', async () => {
    const { id, values } = await filledIn();
    const tag = (await call('POST', '/tags', { name: 'Invoice', color: 'green' })).body as {
      id: string;
    };

    const answers = [
      await call('PATCH', `/documents/${id}`, { title: 'March bill' }),
      await call('PUT', `/documents/${id}/tags/${tag.id}`),
      await call('DELETE', `/documents/${id}/tags/${tag.id}`),
    ];
    const bulk = await call('POST', '/documents/tags', { documentIds: [id], add: [tag.id] });

    for (const answer of answers) expect(answer.body).toMatchObject({ values });
    expect(bulk.body).toMatchObject({ items: [{ id, values }] });
  });

  it('answers an empty list of values on upload', async () => {
    await calls.addField('Vendor', 'text');

    const answer = await harness.upload([filePart('bill.pdf', realPdf(100))]);

    expect(answer).toMatchObject({ status: 201, body: { values: [] } });
  });

  it('keeps values in the trash, uncounted, and brings them back on restore', async () => {
    const { id, values } = await filledIn();

    await call('DELETE', `/documents/${id}`);
    const trashed = await fieldList();
    const trashItem = ((await call('GET', '/trash')).body as { items: object[] }).items[0];
    await call('POST', `/trash/${id}/restore`);

    expect(trashed.map((field) => field.documentCount)).toEqual([0, 0, 0]);
    expect(trashItem).not.toHaveProperty('values');
    expect((await calls.view(id)).body).toMatchObject({ values });
    expect((await fieldList()).map((field) => field.documentCount)).toEqual([1, 0, 1]);
  });
});
