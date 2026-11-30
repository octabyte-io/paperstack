import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { searchCalls } from '../testing/search.js';
import { startUploadHarness } from '../testing/upload-harness.js';

describe('GET /api/v1/search: after:, before: and on: the uploaded date', () => {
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

  /** The ids found by `words` (with `tz` when given), in any order. */
  async function found(words: string, tz?: string): Promise<string[]> {
    const zone = tz === undefined ? '' : `&tz=${encodeURIComponent(tz)}`;
    const { status, body } = await calls.search(`q=${encodeURIComponent(words)}&limit=100${zone}`);
    if (status !== 200) throw new Error(`Searching ${words} answered ${String(status)}`);
    return (body.items ?? []).map((item) => item.id).sort();
  }

  /** Documents uploaded around the turn of 2023 to 2024 and on through March 2024 (all UTC). */
  async function addUploads() {
    const add = (title: string, createdAt: string) => calls.add({ title, createdAt });
    return {
      dec31: await add('December last day', '2023-12-31T12:00:00Z'),
      jan1: await add('January first day', '2024-01-01T00:00:00Z'),
      jan15: await add('January middle', '2024-01-15T09:00:00Z'),
      jan31: await add('January last moment', '2024-01-31T23:59:59Z'),
      feb29: await add('February leap day', '2024-02-29T10:00:00Z'),
      mar1: await add('March first day', '2024-03-01T00:00:00Z'),
      jan2025: await add('Next year', '2025-01-01T08:00:00Z'),
    };
  }

  it('on: finds the documents uploaded on the day, month or year named', async () => {
    const up = await addUploads();

    expect(await found('on:2024-01-15')).toEqual([up.jan15]);
    expect(await found('on:=2024-01-15')).toEqual([up.jan15]);
    expect(await found('on:2024-01')).toEqual([up.jan1, up.jan15, up.jan31].sort());
    expect(await found('ON:2024')).toEqual([up.jan1, up.jan15, up.jan31, up.feb29, up.mar1].sort());
  });

  it('after: and before: leave out the day, month or year named', async () => {
    const up = await addUploads();

    expect(await found('after:2024-01-15')).toEqual(
      [up.jan31, up.feb29, up.mar1, up.jan2025].sort(),
    );
    expect(await found('after:2024-01')).toEqual([up.feb29, up.mar1, up.jan2025].sort());
    expect(await found('after:2024')).toEqual([up.jan2025]);
    expect(await found('before:2024-01-15')).toEqual([up.dec31, up.jan1].sort());
    expect(await found('before:2024')).toEqual([up.dec31]);
  });

  it('before: a month ends on the last day before it, 29 February in a leap year', async () => {
    const up = await addUploads();

    expect(await found('before:2024-03')).toEqual(
      [up.dec31, up.jan1, up.jan15, up.jan31, up.feb29].sort(),
    );
    expect(await found('on:2024-02-29')).toEqual([up.feb29]);
  });

  it('on: takes a range keeping both ends, and * for an open end', async () => {
    const up = await addUploads();

    expect(await found('on:2024-01..2024-02')).toEqual(
      [up.jan1, up.jan15, up.jan31, up.feb29].sort(),
    );
    expect(await found('on:2023-12-31..2024-01-01')).toEqual([up.dec31, up.jan1].sort());
    expect(await found('on:2024-02..*')).toEqual([up.feb29, up.mar1, up.jan2025].sort());
    expect(await found('on:*..2023')).toEqual([up.dec31]);
  });

  it('judges days in tz: 23:30 UTC is the next day in Asia/Karachi', async () => {
    const late = await calls.add({ title: 'Late upload', createdAt: '2024-01-15T23:30:00Z' });

    expect(await found('on:2024-01-15')).toEqual([late]);
    expect(await found('on:2024-01-16')).toEqual([]);
    expect(await found('on:2024-01-16', 'Asia/Karachi')).toEqual([late]);
    expect(await found('on:2024-01-15', 'Asia/Karachi')).toEqual([]);
    expect(await found('after:2024-01-15', 'Asia/Karachi')).toEqual([late]);
  });

  it('leaves out the documents a date word matches under a leading -', async () => {
    const up = await addUploads();

    expect(await found('-on:2024')).toEqual([up.dec31, up.jan2025].sort());
    expect(await found('january -before:2024-01-15')).toEqual([up.jan15, up.jan31].sort());
  });

  it('echoes the dates as the start and end moments in tz', async () => {
    const { status, body } = await calls.search(
      `q=${encodeURIComponent('-on:2024-01 after:2024 before:2024-03-01 on:2024..*')}&tz=Asia%2FKarachi`,
    );

    expect(status).toBe(200);
    const key = (name: string) => ({ kind: 'builtin', name });
    expect(body.words).toEqual([
      {
        kind: 'key',
        text: '-on:2024-01',
        start: 0,
        end: 11,
        negated: true,
        key: key('on'),
        value: { kind: 'dates', from: '2023-12-31T19:00:00.000Z', to: '2024-01-31T19:00:00.000Z' },
      },
      {
        kind: 'key',
        text: 'after:2024',
        start: 12,
        end: 22,
        negated: false,
        key: key('after'),
        value: { kind: 'dates', from: '2024-12-31T19:00:00.000Z', to: null },
      },
      {
        kind: 'key',
        text: 'before:2024-03-01',
        start: 23,
        end: 40,
        negated: false,
        key: key('before'),
        value: { kind: 'dates', from: null, to: '2024-02-29T19:00:00.000Z' },
      },
      {
        kind: 'key',
        text: 'on:2024..*',
        start: 41,
        end: 51,
        negated: false,
        key: key('on'),
        value: { kind: 'dates', from: '2023-12-31T19:00:00.000Z', to: null },
      },
    ]);
  });

  describe('dates not understood', () => {
    /** The answer to searching `words`. */
    const searching = (words: string) => calls.search(`q=${encodeURIComponent(words)}`);

    /** The `400` listing exactly these problems. */
    const notUnderstood = (...problems: Record<string, unknown>[]) => ({
      status: 400,
      body: { code: 'search_words_not_understood', problems },
    });

    it('lists anything but a date, month, year or range as wrong_value', async () => {
      for (const word of [
        'after:yesterday',
        'after:15/01/2024',
        'on:2024-1-5',
        'on:2024-13',
        'on:2023-02-29',
        'on:24',
        'before:2024-01-15T10:00',
        'on:2024..2023',
        'on:2024-03..2024-01-31',
        'on:*..*',
        'on:2024..2025..2026',
        'after:2024..2025',
        'before:*..2024',
        'after:>2024',
        'on:<=2024',
      ]) {
        expect(await searching(word)).toMatchObject(
          notUnderstood({ word, start: 0, end: word.length, kind: 'wrong_value' }),
        );
      }
    });

    it('lists a comma between dates as wrong_value, a range being written with ..', async () => {
      expect(await searching('invoice on:2024-01,2024-03')).toMatchObject(
        notUnderstood({ word: 'on:2024-01,2024-03', start: 8, end: 26, kind: 'wrong_value' }),
      );
    });

    it('lists a date key with nothing after it as missing_value', async () => {
      expect(await searching('invoice after: -before:')).toMatchObject(
        notUnderstood(
          { word: 'after:', start: 8, end: 14, kind: 'missing_value' },
          { word: '-before:', start: 15, end: 23, kind: 'missing_value' },
        ),
      );
    });

    it('lists every bad date word at once with its start and end', async () => {
      expect(await searching('on:2024 after:soon -before:2024..2025 on:')).toMatchObject(
        notUnderstood(
          { word: 'after:soon', start: 8, end: 18, kind: 'wrong_value' },
          { word: '-before:2024..2025', start: 19, end: 37, kind: 'wrong_value' },
          { word: 'on:', start: 38, end: 41, kind: 'missing_value' },
        ),
      );
    });
  });
});
