// Reading a typed day in the viewer's own order (12/03/2026 is 12 March in Britain and 3 December
// in the US) and saying a day back in full words, so the two are never confused.
import { type CalendarDay, daysInMonth, utcStart } from './calendar-day';

export type TypedDay = { day: CalendarDay } | { problem: string };

const example: CalendarDay = { year: 2026, month: 3, day: 12 };

// A month grid words dozens of days; making a formatter is slow, so each is made once.
const formats = new Map<string, Intl.DateTimeFormat>();

function format(
  locale: string | undefined,
  options: Omit<Intl.DateTimeFormatOptions, 'timeZone'>,
): Intl.DateTimeFormat {
  const key = JSON.stringify([locale, options]);
  let made = formats.get(key);
  if (made === undefined) {
    made = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
    formats.set(key, made);
  }
  return made;
}

function numericFormat(locale: string | undefined): Intl.DateTimeFormat {
  return format(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** The order the viewer writes a date's numbers in, such as day, month, year. */
function partOrder(locale: string | undefined): ('day' | 'month' | 'year')[] {
  return numericFormat(locale)
    .formatToParts(0)
    .flatMap((part) =>
      part.type === 'day' || part.type === 'month' || part.type === 'year' ? [part.type] : [],
    );
}

/** A pattern to type to, such as "DD/MM/YYYY". */
export function typingPattern(locale: string | undefined): string {
  const letters = { day: 'DD', month: 'MM', year: 'YYYY' } as const;
  return numericFormat(locale)
    .formatToParts(0)
    .map((part) =>
      part.type === 'day' || part.type === 'month' || part.type === 'year'
        ? letters[part.type]
        : part.value,
    )
    .join('');
}

/**
 * Reads what was typed: the three numbers in the viewer's order (any of `/ . -` or spaces
 * between them), or year-month-day as in 2026-03-12. `null` when nothing was typed.
 */
export function readTypedDay(text: string, locale: string | undefined): TypedDay | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const numbers = trimmed.split(/[\s./-]+/);
  if (numbers.length !== 3 || !numbers.every((part) => /^\d+$/.test(part))) {
    return { problem: `Enter a date like ${numericFormat(locale).format(utcStart(example))}.` };
  }
  const order =
    (numbers[0]?.length ?? 0) > 2 ? (['year', 'month', 'day'] as const) : partOrder(locale);
  const parts = { day: 0, month: 0, year: 0 };
  order.forEach((name, index) => {
    parts[name] = Number(numbers[index]);
  });
  if (parts.year < 1000 || parts.year > 9999) {
    return { problem: 'Enter a year from 1000 to 9999.' };
  }
  if (parts.month < 1 || parts.month > 12 || parts.day < 1 || parts.day > daysInMonth(parts)) {
    return { problem: 'That day does not exist.' };
  }
  return { day: parts };
}

/** The day in full words in the viewer's locale, such as "Thursday, 12 March 2026". */
export function dayInFull(day: CalendarDay, locale: string | undefined): string {
  return format(locale, { dateStyle: 'full' }).format(utcStart(day));
}

/** The month and year, such as "March 2026". */
export function monthTitle(day: CalendarDay, locale: string | undefined): string {
  return format(locale, { month: 'long', year: 'numeric' }).format(utcStart(day));
}

/** Short weekday names, starting on the viewer's first day of the week. */
export function weekdayNames(
  locale: string | undefined,
): { weekday: number; short: string; long: string }[] {
  const first = firstWeekday(locale);
  // 2024-01-01 was a Monday, so day `n` of that week is weekday `n`.
  return Array.from({ length: 7 }, (_, index) => {
    const weekday = ((first - 1 + index) % 7) + 1;
    const at = utcStart({ year: 2024, month: 1, day: weekday });
    const name = (style: 'short' | 'long') => format(locale, { weekday: style }).format(at);
    return { weekday, short: name('short'), long: name('long') };
  });
}

/** 1 (Monday) to 7 (Sunday); Monday where the browser can't say. */
export function firstWeekday(locale: string | undefined): number {
  const resolved = new Intl.Locale(numericFormat(locale).resolvedOptions().locale) as {
    getWeekInfo?: () => { firstDay: number };
  };
  return resolved.getWeekInfo?.().firstDay ?? 1;
}
