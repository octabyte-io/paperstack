import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDocuments } from '../testing/documents.js';
import { valueCalls } from '../testing/fields.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

describe('number values on PUT /api/v1/documents/{id}/fields/{fieldId}', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof valueCalls>;
  /** Mo Diaz, a Member of the same organization. */
  let member: { userId: string; cookie: string };

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = valueCalls(harness);
    const person = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    member = { userId: person.userId, cookie: await signIn(harness.url, person) };
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** One document added by the owner a while ago, and a number field named Amount. */
  async function documentWithAmount(): Promise<{ id: string; amount: string }> {
    const [id] = await addDocuments(harness.databaseUrl, harness.owner, 1, '2026-01-02T03:04:05Z');
    return { id: String(id), amount: await calls.addField('Amount', 'number') };
  }

  /** The `400` that refuses a value, with its one message on `value`. */
  const refused = (message: string) => ({
    status: 400,
    body: expect.objectContaining({
      code: 'validation_failed',
      errors: [{ field: 'value', message }],
    }) as unknown,
  });

  const rangeMessage = 'Must be between -99,999,999,999.9999 and 99,999,999,999.9999.';

  it('saves the exact decimal text and answers it back as sent', async () => {
    const { id, amount } = await documentWithAmount();

    const saved = await calls.set(id, amount, ' 1234.50 ');

    expect(saved).toMatchObject({
      status: 200,
      body: { values: [{ fieldId: amount, value: '1234.50' }] },
    });
    expect((await calls.view(id)).body).toMatchObject({
      values: [{ fieldId: amount, value: '1234.50' }],
    });
  });

  it('accepts up to 4 decimal places and refuses 5, never rounding', async () => {
    const { id, amount } = await documentWithAmount();

    expect((await calls.set(id, amount, '0.1234')).body).toMatchObject({
      values: [{ value: '0.1234' }],
    });
    expect(await calls.set(id, amount, '0.12345')).toMatchObject(
      refused('Use at most 4 decimal places.'),
    );
    expect((await calls.view(id)).body).toMatchObject({ values: [{ value: '0.1234' }] });
  });

  it('accepts the largest and smallest numbers and refuses one step past each', async () => {
    const { id, amount } = await documentWithAmount();

    for (const edge of ['99999999999.9999', '-99999999999.9999']) {
      expect((await calls.set(id, amount, edge)).body).toMatchObject({ values: [{ value: edge }] });
    }
    for (const past of ['100000000000', '-100000000000', '100000000000.0000']) {
      expect(await calls.set(id, amount, past)).toMatchObject(refused(rangeMessage));
    }
  });

  it('refuses anything but the plain form with "Must be a number."', async () => {
    const { id, amount } = await documentWithAmount();
    const notPlain = [
      '1,234.50',
      '12,5',
      'twelve',
      '12abc',
      '+12',
      '1 234',
      '1e5',
      'NaN',
      'Infinity',
      '.5',
      '5.',
      '-',
    ];

    for (const typed of notPlain) {
      expect(await calls.set(id, amount, typed)).toMatchObject(refused('Must be a number.'));
    }
    expect((await calls.view(id)).body).toMatchObject({ values: [] });
  });

  it('refuses a value that is not a JSON string, such as the number 12', async () => {
    const { id, amount } = await documentWithAmount();

    expect(await calls.set(id, amount, 12)).toMatchObject(refused('Must be a string.'));
  });

  it('drops leading zeros and saves negative zero as zero, keeping trailing zeros', async () => {
    const { id, amount } = await documentWithAmount();
    const saves = [
      ['007', '7'],
      ['00.5', '0.5'],
      ['-0', '0'],
      ['-0.00', '0.00'],
      ['-007.10', '-7.10'],
      ['000000000000099', '99'],
    ];

    for (const [typed, stored] of saves) {
      expect((await calls.set(id, amount, typed)).body).toMatchObject({
        values: [{ value: stored }],
      });
    }
  });

  it('clears the field when the value is empty once trimmed', async () => {
    const { id, amount } = await documentWithAmount();
    await calls.set(id, amount, '12');

    expect(await calls.set(id, amount, '  ')).toMatchObject({ status: 200, body: { values: [] } });
  });

  it('moves updated at and by for 1234.5 to 1234.50, but not for 1234.50 again', async () => {
    const { id, amount } = await documentWithAmount();
    await calls.set(id, amount, '1234.5');
    const putBack = () =>
      harness.sql('update documents set updated_at = $2, updated_by = $3 where id = $1', [
        id,
        '2026-01-02T03:04:05Z',
        harness.owner.userId,
      ]);
    await putBack();
    const before = (await calls.view(id)).body;

    const changed = await calls.set(id, amount, '1234.50', member.cookie);
    await putBack();
    const settled = (await calls.view(id)).body;
    const again = await calls.set(id, amount, '1234.50', member.cookie);

    expect(changed.body).toMatchObject({ updatedBy: { id: member.userId, name: 'Mo Diaz' } });
    expect(changed.body.updatedAt).not.toBe(before.updatedAt);
    expect(again).toEqual({ status: 200, body: { ...settled, level: 'delete' } });
  });
});
