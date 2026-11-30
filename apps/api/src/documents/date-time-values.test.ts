import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments, putInTrash } from '../testing/documents.js';
import { valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('date and time values on PUT /api/v1/documents/{id}/fields/{fieldId}', () => {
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

  /** One document added by the owner a while ago, and a date and time field named Signed At. */
  async function documentWithSignedAt(): Promise<{ id: string; signed: string }> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-02T03:04:05Z');
    return { id: String(id), signed: await calls.addField('Signed At', 'date_time') };
  }

  /** The `400` that refuses a value, with its one message on `value`. */
  const refused = (message: string) => ({
    status: 400,
    body: expect.objectContaining({
      code: 'validation_failed',
      errors: [{ field: 'value', message }],
    }) as unknown,
  });

  const momentMessage = 'Enter a date and time like 2026-03-12T09:30Z.';
  const secondsMessage = 'Times are saved to the minute; leave out seconds.';
  const yearMessage = 'Enter a year from 1000 to 9999.';

  it('makes a date and time field with POST /api/v1/fields', async () => {
    const response = await fetch(`${harness.url}/api/v1/fields`, {
      method: 'POST',
      headers: { cookie: harness.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Signed At', type: 'date_time' }),
    });

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ name: 'Signed At', type: 'date_time' });
  });

  it('saves 2026-03-12T10:30+01:00 and answers it in UTC to the minute', async () => {
    const { id, signed } = await documentWithSignedAt();

    const saved = await calls.set(id, signed, ' 2026-03-12T10:30+01:00 ');

    expect(saved).toMatchObject({
      status: 200,
      body: { values: [{ fieldId: signed, value: '2026-03-12T09:30:00.000Z' }] },
    });
    expect((await calls.view(id)).body).toMatchObject({
      values: [{ fieldId: signed, value: '2026-03-12T09:30:00.000Z' }],
    });
  });

  it('accepts whole minutes written with zero seconds and milliseconds', async () => {
    const { id, signed } = await documentWithSignedAt();

    for (const sent of ['2026-03-12T09:30:00Z', '2026-03-12T04:30:00.000-05:00']) {
      expect((await calls.set(id, signed, sent)).body).toMatchObject({
        values: [{ value: '2026-03-12T09:30:00.000Z' }],
      });
    }
  });

  it('refuses a moment with no zone, a plain day and other text, keeping the saved one', async () => {
    const { id, signed } = await documentWithSignedAt();
    await calls.set(id, signed, '2026-03-12T09:30Z');
    const notAMoment = [
      '2026-03-12T09:30',
      '2026-03-12 09:30',
      '2026-03-12',
      '2026-02-30T09:30Z',
      '2026-03-12T25:00Z',
      '2026-03-12T09:30+25:00',
      '12/03/2026 09:30Z',
      'next Tuesday',
    ];

    for (const typed of notAMoment) {
      expect(await calls.set(id, signed, typed)).toMatchObject(refused(momentMessage));
    }
    expect((await calls.view(id)).body).toMatchObject({
      values: [{ value: '2026-03-12T09:30:00.000Z' }],
    });
  });

  it('refuses seconds and milliseconds rather than rounding them', async () => {
    const { id, signed } = await documentWithSignedAt();

    for (const precise of ['2026-03-12T09:30:15Z', '2026-03-12T09:30:00.250Z']) {
      expect(await calls.set(id, signed, precise)).toMatchObject(refused(secondsMessage));
    }
    expect((await calls.view(id)).body).toMatchObject({ values: [] });
  });

  it('accepts the years 1000 and 9999 and refuses 0999 and 10000', async () => {
    const { id, signed } = await documentWithSignedAt();

    for (const edge of ['1000-01-01T00:00:00.000Z', '9999-12-31T23:59:00.000Z']) {
      expect((await calls.set(id, signed, edge)).body).toMatchObject({ values: [{ value: edge }] });
    }
    for (const past of ['0999-12-31T23:59Z', '10000-01-01T00:00Z', '1000-01-01T00:30+01:00']) {
      expect(await calls.set(id, signed, past)).toMatchObject(refused(yearMessage));
    }
  });

  it('clears the field for an empty value or only spaces', async () => {
    const { id, signed } = await documentWithSignedAt();

    for (const empty of ['', '   ']) {
      await calls.set(id, signed, '2026-03-12T09:30Z');
      expect(await calls.set(id, signed, empty)).toMatchObject({
        status: 200,
        body: { values: [] },
      });
    }
  });

  it('refuses a value of the wrong kind, such as true, with the date and time message', async () => {
    const { id, signed } = await documentWithSignedAt();

    for (const wrong of [true, 1773307800000, null, ['2026-03-12T09:30Z']]) {
      expect(await calls.set(id, signed, wrong)).toMatchObject(refused(momentMessage));
    }
  });

  it('answers 404 for a document in the Trash', async () => {
    const { id, signed } = await documentWithSignedAt();
    await putInTrash(harness.databaseUrl, [id], harness.owner, '2026-03-01T10:00:00Z');

    expect(await calls.set(id, signed, '2026-03-12T09:30Z')).toMatchObject({
      status: 404,
      body: { code: 'document_not_found' },
    });
  });

  it('moves updated at only when the moment really changes, not for another offset', async () => {
    const { id, signed } = await documentWithSignedAt();
    await calls.set(id, signed, '2026-03-12T10:30+01:00');
    await harness.sql('update documents set updated_at = $2 where id = $1', [
      id,
      '2026-01-02T03:04:05Z',
    ]);
    const settled = (await calls.view(id)).body;

    const sameMoment = await calls.set(id, signed, '2026-03-12T09:30Z');
    const changed = await calls.set(id, signed, '2026-03-12T09:31Z');

    expect(sameMoment).toEqual({ status: 200, body: settled });
    expect(changed.body.updatedAt).not.toBe(settled.updatedAt);
  });
});
