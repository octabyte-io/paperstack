import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('date values on PUT /api/v1/documents/{id}/fields/{fieldId}', () => {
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

  /** One document added by the owner a while ago, and a date field named Due Date. */
  async function documentWithDueDate(): Promise<{ id: string; due: string }> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-02T03:04:05Z');
    return { id: String(id), due: await calls.addField('Due Date', 'date') };
  }

  /** The `400` that refuses a value, with its one message on `value`. */
  const refused = (message: string) => ({
    status: 400,
    body: expect.objectContaining({
      code: 'validation_failed',
      errors: [{ field: 'value', message }],
    }) as unknown,
  });

  const dateMessage = 'Enter a date like 2026-03-12.';
  const yearMessage = 'Enter a year from 1000 to 9999.';

  it('makes a date field with POST /api/v1/fields', async () => {
    const response = await fetch(`${harness.url}/api/v1/fields`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Due Date', type: 'date' }),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ name: 'Due Date', type: 'date' });
  });

  it('saves 2026-03-12 and answers it back exactly', async () => {
    const { id, due } = await documentWithDueDate();

    const saved = await calls.set(id, due, ' 2026-03-12 ');

    expect(saved).toMatchObject({
      status: 200,
      body: { values: [{ fieldId: due, value: '2026-03-12' }] },
    });
    expect((await calls.view(id)).body).toMatchObject({
      values: [{ fieldId: due, value: '2026-03-12' }],
    });
  });

  it('refuses other formats, a time part and impossible days, keeping the saved day', async () => {
    const { id, due } = await documentWithDueDate();
    await calls.set(id, due, '2026-03-12');
    const notADay = [
      '2026-02-30',
      '2026-02-29',
      '2026-13-01',
      '2026-00-10',
      '2026-04-31',
      '12/03/2026',
      '2026-3-12',
      '2026-03-12T09:30:00Z',
      '2026-03-12 09:30',
      'next Tuesday',
    ];

    for (const typed of notADay) {
      expect(await calls.set(id, due, typed)).toMatchObject(refused(dateMessage));
    }
    expect((await calls.view(id)).body).toMatchObject({ values: [{ value: '2026-03-12' }] });
  });

  it('accepts 29 February in a leap year', async () => {
    const { id, due } = await documentWithDueDate();

    expect((await calls.set(id, due, '2024-02-29')).body).toMatchObject({
      values: [{ value: '2024-02-29' }],
    });
  });

  it('accepts the years 1000 and 9999 and refuses 0999 and 10000', async () => {
    const { id, due } = await documentWithDueDate();

    for (const edge of ['1000-01-01', '9999-12-31']) {
      expect((await calls.set(id, due, edge)).body).toMatchObject({ values: [{ value: edge }] });
    }
    for (const past of ['0999-12-31', '10000-01-01']) {
      expect(await calls.set(id, due, past)).toMatchObject(refused(yearMessage));
    }
  });

  it('clears the field for an empty value or only spaces', async () => {
    const { id, due } = await documentWithDueDate();

    for (const empty of ['', '   ']) {
      await calls.set(id, due, '2026-03-12');
      expect(await calls.set(id, due, empty)).toMatchObject({ status: 200, body: { values: [] } });
    }
  });

  it('refuses a value of the wrong kind, such as true, with the date message', async () => {
    const { id, due } = await documentWithDueDate();

    for (const wrong of [true, 20260312, null, ['2026-03-12']]) {
      expect(await calls.set(id, due, wrong)).toMatchObject(refused(dateMessage));
    }
  });

  it('answers 404 for a document in the Trash', async () => {
    const { id, due } = await documentWithDueDate();
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-03-01T10:00:00Z');

    expect(await calls.set(id, due, '2026-03-12')).toMatchObject({
      status: 404,
      body: { code: 'document_not_found' },
    });
  });

  it('moves updated at and by only when the day really changes', async () => {
    const { id, due } = await documentWithDueDate();
    await calls.set(id, due, '2026-03-12');
    await harness.sql('update documents set updated_at = $2 where id = $1', [
      id,
      '2026-01-02T03:04:05Z',
    ]);
    const settled = (await calls.view(id)).body;

    const again = await calls.set(id, due, '2026-03-12');
    const changed = await calls.set(id, due, '2026-03-13');

    expect(again).toEqual({ status: 200, body: settled });
    expect(changed.body.updatedAt).not.toBe(settled.updatedAt);
  });
});
