import { readDay } from '@paperstack/search-words';
import { type CalendarDay, utcStart } from '@paperstack/ui/lib/calendar-day';

// A date field's value: a plain calendar day the api sends and takes as `YYYY-MM-DD`. It is never
// read as a moment, so it is the same day for every viewer, wherever they are.

/**
 * The day `value` (`2026-03-12`) names, or `null` when it isn't one the api takes: a real day
 * (never 30 February) in the years 1000 to 9999.
 */
export function dayOf(value: string): CalendarDay | null {
  return readDay(value) ?? null;
}

/** `day` as the api takes it: `2026-03-12`. */
export function dayValue({ year, month, day }: CalendarDay): string {
  const two = (count: number) => String(count).padStart(2, '0');
  return `${String(year).padStart(4, '0')}-${two(month)}-${two(day)}`;
}

/**
 * The day in full in the viewer's locale (the browser's when left out), medium style: "Mar 12,
 * 2026". Never "Today" or "Yesterday", and worded in UTC so no time zone can move it a day.
 */
export function showDay(value: string, locale?: string): string {
  const day = dayOf(value);
  if (!day) return value;
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
    utcStart(day),
  );
}

/**
 * The day `value` short, day first with a three-letter month ("14 Sep"), with its year when it
 * isn't `thisYear` ("5 Jan 2025"); worded in UTC like {@link showDay}.
 */
export function shortDay(value: string, thisYear?: number): string {
  const day = dayOf(value);
  if (!day) return value;
  // en-US gives the three-letter month ("Sep"; en-GB says "Sept"); the day goes first by hand.
  const month = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' }).format(
    utcStart(day),
  );
  const short = `${String(day.day)} ${month}`;
  return day.year === thisYear ? short : `${short} ${String(day.year)}`;
}
