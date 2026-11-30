import type { SearchWordOperator } from '@paperstack/search-words';
import { z } from 'zod';
import { dayStartIn } from '../days.js';
import { type RangeEnds, readRange } from './ranges.js';

// How search words write dates (`2024-01-15`, `2024-01`, `2024`), shared by every key that takes
// one (`after:`, `before:`, `on:`, date and date-and-time fields): a day, month or year, compared
// or as a range `a..b` with `*` for an open end, read into plain days, then into moments in a zone.

/**
 * Plain days (`YYYY-MM-DD`): from the day `from` (kept) up to the day `to` (left out). A missing
 * end is open.
 */
export interface DayRange {
  from?: string;
  to?: string;
}

/** A day, month or year written in search words: its first day, and the day after its last. */
interface Period {
  first: string;
  next?: string;
}

/** The day `at` (a UTC midnight) as `YYYY-MM-DD`, or none past year 9999. */
const dayText = (at: Date): string | undefined =>
  at.getUTCFullYear() > 9999 ? undefined : at.toISOString().slice(0, 10);

/** A UTC midnight; `Date.UTC` would read years below 100 as 1900s, so the year is set apart. */
function midnight(year: number, month: number, day: number): Date {
  const at = new Date(0);
  at.setUTCFullYear(year, month - 1, day);
  return at;
}

/**
 * A date as written in search words: `YYYY-MM-DD`, `YYYY-MM` (the whole month) or `YYYY` (the
 * whole year), a real calendar day, from year 1000.
 */
const PeriodText = z
  .string()
  .regex(/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/u)
  .transform((text, context): Period => {
    const [year = 0, month, day] = text.split('-').map(Number);
    const first = midnight(year, month ?? 1, day ?? 1);
    const real =
      year >= 1000 &&
      first.getUTCFullYear() === year &&
      first.getUTCMonth() === (month ?? 1) - 1 &&
      first.getUTCDate() === (day ?? 1);
    if (!real) {
      context.addIssue({ code: 'custom', message: 'Is not a day, month or year.' });
      return z.NEVER;
    }
    const next =
      day !== undefined
        ? midnight(year, month ?? 1, day + 1)
        : month !== undefined
          ? midnight(year, month + 1, 1)
          : midnight(year + 1, 1, 1);
    return { first: dayText(first) ?? text, next: dayText(next) };
  });

/** The period `text` names, or none when it isn't a date. */
function periodOf(text: string): Period | undefined {
  const read = PeriodText.safeParse(text.trim());
  return read.success ? read.data : undefined;
}

/** The days from the period `from` up to the end of the period `to`, both kept; never reversed. */
function daysBetween({ from, to }: RangeEnds<Period>): DayRange | undefined {
  const range: DayRange = { from: from?.first, to: to?.next };
  if (range.from !== undefined && range.to !== undefined && range.from >= range.to)
    return undefined;
  return range;
}

/**
 * The days a date value names with `op`: on it (`:`), after it or before it (leaving out the period
 * named), from it or up to it (keeping it), or, with `:`, a range `a..b`. Anything else, a comma
 * list among it, is not a date value: `undefined`.
 */
export function readDays(value: string, op: SearchWordOperator): DayRange | undefined {
  const range = readRange(value, periodOf);
  if (range !== 'none') return op === ':' && range !== undefined ? daysBetween(range) : undefined;
  const period = periodOf(value);
  if (period === undefined) return undefined;
  switch (op) {
    case ':':
    case '=':
      return { from: period.first, to: period.next };
    case '>':
      return period.next === undefined ? undefined : { from: period.next };
    case '>=':
      return { from: period.first };
    case '<':
      return { to: period.first };
    case '<=':
      return { to: period.next };
  }
}

/** A range of moments (ISO times): from `from` (kept) up to `to` (left out), `null` for open. */
export interface MomentRange {
  from: string | null;
  to: string | null;
}

/** `days` as moments, each day judged in the IANA zone `timeZone`. */
export function momentsOf({ from, to }: DayRange, timeZone: string): MomentRange {
  const at = (day: string | undefined) =>
    day === undefined ? null : new Date(dayStartIn(day, timeZone)).toISOString();
  return { from: at(from), to: at(to) };
}
