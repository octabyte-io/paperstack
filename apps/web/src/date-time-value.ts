import type { CalendarDay } from '@paperstack/ui/lib/calendar-day';
import type { CalendarTime } from '@paperstack/ui/lib/typed-time';

// A date and time field's value: one moment, which the api sends and takes in UTC to the minute
// (`2026-03-12T08:30:00.000Z`). People see and pick it in their own time zone (the browser's when
// left out); the writer's zone is never kept.

/** A day and a time of day on the clock of one time zone. */
export interface LocalMoment {
  day: CalendarDay;
  time: CalendarTime;
}

/** The day and time on the clock of `timeZone` at `at` (milliseconds since 1970). */
function clockAt(at: number, timeZone: string | undefined): LocalMoment {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((each) => each.type === type)?.value);
  return {
    day: { year: part('year'), month: part('month'), day: part('day') },
    time: { hours: part('hour'), minutes: part('minute') },
  };
}

/** The moment's clock reading as if it were UTC, in milliseconds. */
function asIfUtc({ day, time }: LocalMoment): number {
  const at = new Date(0);
  at.setUTCFullYear(day.year, day.month - 1, day.day);
  at.setUTCHours(time.hours, time.minutes, 0, 0);
  return at.getTime();
}

/** The day and time `value` falls on in `timeZone`, or `null` when `value` isn't a moment. */
export function momentOf(value: string, timeZone?: string): LocalMoment | null {
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : clockAt(at, timeZone);
}

/**
 * The moment `day` at `time` on the clock of `timeZone`, as the api takes it: in UTC, such as
 * `2026-03-12T08:30:00.000Z` for 09:30 in Berlin. A time the clocks skip when they go forward is
 * read with one of the offsets either side of the change.
 */
export function momentValue(day: CalendarDay, time: CalendarTime, timeZone?: string): string {
  const wanted = asIfUtc({ day, time });
  const offsetAt = (at: number) => asIfUtc(clockAt(at, timeZone)) - at;
  const guess = wanted - offsetAt(wanted);
  return new Date(wanted - offsetAt(guess)).toISOString();
}

/**
 * The moment in full in the viewer's locale and time zone, medium date and short time: "Mar 12,
 * 2026, 3:30 AM". Never "Today": the short relative style is only for upload and sign-in times.
 */
export function showMoment(
  value: string,
  { locale, timeZone }: { locale?: string; timeZone?: string } = {},
): string {
  const at = Date.parse(value);
  if (Number.isNaN(at)) return value;
  // Some locales put a narrow no-break space before AM/PM; a plain space reads the same.
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone })
    .format(at)
    .replace(/\u202f/gu, ' ');
}

/**
 * The name of `timeZone` in the viewer's locale, such as "Central European Time" or "Coordinated
 * Universal Time"; its IANA name (`Asia/Karachi`) when the locale only knows an offset for it.
 */
export function timeZoneName({ locale, timeZone }: { locale?: string; timeZone?: string } = {}) {
  const named = (style: 'longGeneric' | 'long') =>
    new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: style })
      .formatToParts(Date.now())
      .find((part) => part.type === 'timeZoneName')?.value;
  const name = [named('longGeneric'), named('long')].find(
    (each) => each !== undefined && !each.startsWith('GMT'),
  );
  return name ?? new Intl.DateTimeFormat(locale, { timeZone }).resolvedOptions().timeZone;
}
