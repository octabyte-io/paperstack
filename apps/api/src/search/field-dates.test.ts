import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/search: date and date-and-time fields by name', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  let calls: ReturnType<typeof searchCalls>;

  beforeAll(async () => {
    harness = await startUploadHarness();
    calls = searchCalls(harness);
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** The answer to searching `words` (with `tz` when given). */
  function searching(words: string, tz?: string) {
    const zone = tz === undefined ? '' : `&tz=${encodeURIComponent(tz)}`;
    return calls.search(`q=${encodeURIComponent(words)}&limit=100${zone}`);
  }

  /** The ids found by `words` (with `tz` when given), in any order. */
  async function found(words: string, tz?: string): Promise<string[]> {
    const { status, body } = await searching(words, tz);
    if (status !== 200) throw new Error(`Searching ${words} answered ${String(status)}`);
    return (body.items ?? []).map((item) => item.id).sort();
  }

  /** Adds a document titled `title` with `value` in field `fieldId` (none when `undefined`). */
  async function addWith(title: string, fieldId: string, value: unknown): Promise<string> {
    const id = await calls.add({ title });
    if (value !== undefined) await calls.setValue(id, fieldId, value);
    return id;
  }

  /** A date field "Due" and documents due around the turn of 2023 to 2024, and one with no date. */
  async function addDue() {
    const due = await calls.field('Due', 'date');
    return {
      due,
      dec31: await addWith('A', due, '2023-12-31'),
      jan15: await addWith('B', due, '2024-01-15'),
      feb29: await addWith('C', due, '2024-02-29'),
      jan2025: await addWith('D', due, '2025-01-01'),
      none: await addWith('E', due, undefined),
    };
  }

  it('finds a date on the day, month or year named', async () => {
    const up = await addDue();

    expect(await found('due:2024-01-15')).toEqual([up.jan15]);
    expect(await found('Due:2024-02')).toEqual([up.feb29]);
    expect(await found('due:2024')).toEqual([up.jan15, up.feb29].sort());
    expect(await found('due:=2024-02-29')).toEqual([up.feb29]);
  });

  it('compares a date with > < >= <=, leaving out or keeping the period named', async () => {
    const up = await addDue();

    expect(await found('due:>2024-01-15')).toEqual([up.feb29, up.jan2025].sort());
    expect(await found('due:>2024')).toEqual([up.jan2025]);
    expect(await found('due:<2024')).toEqual([up.dec31]);
    expect(await found('due:>=2024-02-29')).toEqual([up.feb29, up.jan2025].sort());
    expect(await found('due:<=2024-01')).toEqual([up.dec31, up.jan15].sort());
  });

  it('takes a range keeping both ends, and * for an open end', async () => {
    const up = await addDue();

    expect(await found('due:2024-01..2024-02')).toEqual([up.jan15, up.feb29].sort());
    expect(await found('due:2024-02..*')).toEqual([up.feb29, up.jan2025].sort());
    expect(await found('due:*..2023')).toEqual([up.dec31]);
  });

  it('leaves out what a - date word matches, keeping documents with no date; has: and no:', async () => {
    const up = await addDue();

    expect(await found('-due:2024')).toEqual([up.dec31, up.jan2025, up.none].sort());
    expect(await found('no:due')).toEqual([up.none]);
    expect(await found('has:due -due:<2025')).toEqual([up.jan2025]);
  });

  it('judges a date and time by its day in tz: 23:30 UTC is the next day in Asia/Karachi', async () => {
    const signed = await calls.field('Signed', 'date_time');
    const late = await addWith('Late', signed, '2024-01-15T23:30:00Z');
    const early = await addWith('Early', signed, '2024-01-15T08:00:00Z');
    await addWith('None', signed, undefined);

    expect(await found('signed:2024-01-15')).toEqual([late, early].sort());
    expect(await found('signed:2024-01-16')).toEqual([]);
    expect(await found('signed:2024-01-16', 'Asia/Karachi')).toEqual([late]);
    expect(await found('signed:2024-01-15', 'Asia/Karachi')).toEqual([early]);
    expect(await found('signed:>2024-01-15', 'Asia/Karachi')).toEqual([late]);
    expect(await found('signed:2024-01', 'Asia/Karachi')).toEqual([late, early].sort());
    expect(await found('-signed:2024-01-16', 'Asia/Karachi')).toHaveLength(2);
  });

  it('echoes a date word as the start and end moments in tz', async () => {
    const due = await calls.field('Due', 'date');
    const signed = await calls.field('Signed', 'date_time');
    const { status, body } = await searching('due:2024-01 -signed:>=2024', 'Asia/Karachi');

    expect(status).toBe(200);
    expect(body.words).toEqual([
      {
        kind: 'key',
        text: 'due:2024-01',
        start: 0,
        end: 11,
        negated: false,
        key: { kind: 'field', id: due, name: 'Due', type: 'date' },
        value: { kind: 'dates', from: '2023-12-31T19:00:00.000Z', to: '2024-01-31T19:00:00.000Z' },
      },
      {
        kind: 'key',
        text: '-signed:>=2024',
        start: 12,
        end: 26,
        negated: true,
        key: { kind: 'field', id: signed, name: 'Signed', type: 'date_time' },
        value: { kind: 'dates', from: '2023-12-31T19:00:00.000Z', to: null },
      },
    ]);
  });

  it('lists anything but a date, month, year or range as wrong_value, and no date as missing_value', async () => {
    await calls.field('Due', 'date');
    await calls.field('Signed', 'date_time');

    for (const word of [
      'due:yesterday',
      'due:15/01/2024',
      'due:2024-13',
      'due:2023-02-29',
      'signed:2024-01-15T10:00',
      'due:2024..2023',
      'due:*..*',
      'due:2024-01,2024-03',
      'signed:>2024..2025',
    ]) {
      expect(await searching(word), word).toMatchObject({
        status: 400,
        body: {
          code: 'search_words_not_understood',
          problems: [{ word, start: 0, end: word.length, kind: 'wrong_value' }],
        },
      });
    }
    expect(await searching('invoice due: -signed:<')).toMatchObject({
      status: 400,
      body: {
        problems: [
          { word: 'due:', start: 8, end: 12, kind: 'missing_value' },
          { word: '-signed:<', start: 13, end: 22, kind: 'missing_value' },
        ],
      },
    });
  });
});
