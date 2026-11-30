import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { putInTrash } from '../testing/documents.js';
import { fieldQuery, filterCalls, type FilteredPage, idsOf } from '../testing/field-filter.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/documents?field= on date and date-and-time values', () => {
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
  const inZone = (zone: string, ...conditions: string[]) =>
    calls.list(`${fieldQuery(...conditions)}&tz=${encodeURIComponent(zone)}`);

  /** The `400` refusing the filter, with this message on `field`. */
  const refusedOnField = (page: FilteredPage, message: string) => {
    expect(page.status).toBe(400);
    expect(page.body.code).toBe('validation_failed');
    expect(page.body.errors).toEqual([{ field: 'field', message }]);
  };

  it('finds a date on a day, leaves the day out of before and after, and keeps both ends of between', async () => {
    const due = await calls.addField('Due Date', 'date');
    const early = await calls.addValued({ [due]: '2026-10-30' }, '2026-10-03T09:00:00Z');
    const onDay = await calls.addValued({ [due]: '2026-10-31' }, '2026-10-02T09:00:00Z');
    const late = await calls.addValued({ [due]: '2026-11-01' }, '2026-10-01T09:00:00Z');

    expect(idsOf(await list(`${due}:on:2026-10-31`))).toEqual([onDay]);
    expect(idsOf(await list(`${due}:before:2026-10-31`))).toEqual([early]);
    expect(idsOf(await list(`${due}:after:2026-10-31`))).toEqual([late]);
    expect(idsOf(await list(`${due}:between:2026-10-31,2026-11-01`))).toEqual([onDay, late]);
    expect(idsOf(await list(`${due}:between:2026-10-31,2026-10-31`))).toEqual([onDay]);
  });

  it('ignores tz for plain dates: a day is the same day everywhere', async () => {
    const due = await calls.addField('Due Date', 'date');
    const onDay = await calls.addValued({ [due]: '2026-10-31' });

    expect(idsOf(await inZone('Asia/Karachi', `${due}:on:2026-10-31`))).toEqual([onDay]);
    expect(idsOf(await inZone('Pacific/Kiritimati', `${due}:after:2026-10-30`))).toEqual([onDay]);
  });

  it('judges a date-and-time day from midnight to midnight in tz, UTC when left out', async () => {
    const signed = await calls.addField('Signed At', 'date_time');
    const lateEvening = await calls.addValued({ [signed]: '2026-10-30T23:30Z' });

    expect(idsOf(await inZone('Asia/Karachi', `${signed}:on:2026-10-31`))).toEqual([lateEvening]);
    expect(idsOf(await list(`${signed}:on:2026-10-31`))).toEqual([]);
    expect(idsOf(await list(`${signed}:on:2026-10-30`))).toEqual([lateEvening]);
    expect(idsOf(await inZone('Asia/Karachi', `${signed}:before:2026-10-31`))).toEqual([]);
    expect(idsOf(await inZone('Asia/Karachi', `${signed}:after:2026-10-30`))).toEqual([
      lateEvening,
    ]);
    expect(idsOf(await list(`${signed}:after:2026-10-30`))).toEqual([]);
    expect(idsOf(await inZone('America/New_York', `${signed}:on:2026-10-30`))).toEqual([
      lateEvening,
    ]);
  });

  it('keeps both ends of a date-and-time between, through the last minute of the last day', async () => {
    const signed = await calls.addField('Signed At', 'date_time');
    const first = await calls.addValued({ [signed]: '2026-10-01T00:00Z' }, '2026-10-03T09:00:00Z');
    const last = await calls.addValued({ [signed]: '2026-10-02T23:59Z' }, '2026-10-02T09:00:00Z');
    await calls.addValued({ [signed]: '2026-10-03T00:00Z' }, '2026-10-01T09:00:00Z');
    await calls.addValued({ [signed]: '2026-09-30T23:59Z' }, '2026-09-30T09:00:00Z');

    expect(idsOf(await list(`${signed}:between:2026-10-01,2026-10-02`))).toEqual([first, last]);
  });

  it('starts the day at its first moment when the clocks skip midnight', async () => {
    // Santiago moves its clocks from 00:00 to 01:00 on 6 September 2026: that day starts at 04:00 UTC.
    const signed = await calls.addField('Signed At', 'date_time');
    const firstMoment = await calls.addValued({ [signed]: '2026-09-06T04:00Z' });

    expect(idsOf(await inZone('America/Santiago', `${signed}:on:2026-09-06`))).toEqual([
      firstMoment,
    ]);
    expect(idsOf(await inZone('America/Santiago', `${signed}:before:2026-09-06`))).toEqual([]);
  });

  it('finds documents with no date by empty and with one by filled, never from the trash', async () => {
    for (const type of ['date', 'date_time']) {
      await harness.reset();
      const field = await calls.addField('When', type);
      const value = type === 'date' ? '2026-10-31' : '2026-10-31T09:00Z';
      const dated = await calls.addValued({ [field]: value }, '2026-10-03T09:00:00Z');
      const waiting = await calls.addValued({}, '2026-10-02T09:00:00Z');
      const trashed = await calls.addValued({ [field]: value }, '2026-10-01T09:00:00Z');
      const trashedEmpty = await calls.addValued({}, '2026-10-01T08:00:00Z');
      await putInTrash(
        harness.databaseUrl,
        [trashed, trashedEmpty],
        harness.owner,
        '2026-10-04T09:00:00Z',
      );

      expect(idsOf(await list(`${field}:filled`))).toEqual([dated]);
      expect(idsOf(await list(`${field}:empty`))).toEqual([waiting]);
      expect(idsOf(await list(`${field}:on:2026-10-31`))).toEqual([dated]);
    }
  });

  it('refuses an impossible day, reversed ends and conditions a date does not offer', async () => {
    const due = await calls.addField('Due Date', 'date');
    const signed = await calls.addField('Signed At', 'date_time');
    const cases: [string, string][] = [
      [`${due}:on:2026-02-30`, 'Due Date: Enter a date like 2026-03-12.'],
      [`${due}:before:31/10/2026`, 'Due Date: Enter a date like 2026-03-12.'],
      [`${due}:after:0999-12-31`, 'Due Date: Enter a year from 1000 to 9999.'],
      [`${due}:between:2026-11-01,2026-10-31`, 'Due Date: Put the earlier day first.'],
      [`${due}:between:2026-11-01`, 'Due Date: Give two days separated by a comma.'],
      [`${due}:on:`, 'Due Date: Needs a value.'],
      [`${due}:contains:2026`, `Due Date: A date field doesn't offer "contains".`],
      [`${due}:is:2026-10-31`, `Due Date: A date field doesn't offer "is".`],
      [`${signed}:on:2026-10-31T09:00Z`, 'Signed At: Enter a date like 2026-03-12.'],
      [`${signed}:between:2026-11-01,2026-10-31`, 'Signed At: Put the earlier day first.'],
      [`${signed}:lt:2026-10-31`, `Signed At: A date and time field doesn't offer "lt".`],
    ];

    for (const [condition, message] of cases) {
      refusedOnField(await list(condition), message);
    }
  });
});
