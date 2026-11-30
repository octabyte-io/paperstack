// Moments as AI keeps and compares them, the same on the server and in the section. A date and
// time field's value is a moment PaperStack saves in UTC (`2026-03-12T08:30:00.000Z`). A document
// that states no zone gives only a clock reading, which AI keeps as a zone-less moment
// (`2026-03-12T09:30`, the form itself marking it): it becomes a real moment only in someone's
// own time zone, the person accepting it (their browser's) or the person looking.

/** A zone-less moment: a day and a time to the minute, with no zone. */
const zoneless = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u;

/** Whether `value` is a zone-less moment, such as `2026-03-12T09:30`. */
export const isZoneless = (value: string) => zoneless.test(value);

/** The parts of a clock reading to the minute, on a 24-hour clock. */
const toTheMinute = {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
} as const;

/** The clock reading of `timeZone` (the browser's when left out) at `at`, in ms as if it were UTC. */
function clockAt(at: number, timeZone: string | undefined): number {
  const parts = new Intl.DateTimeFormat('en-US', { ...toTheMinute, timeZone }).formatToParts(at);
  const read: Partial<Record<string, number>> = Object.fromEntries(
    parts.map(({ type, value }) => [type, Number(value)]),
  );
  const { year = 0, month = 1, day = 1, hour = 0, minute = 0 } = read;
  return Date.UTC(year, month - 1, day, hour, minute);
}

const two = (count: number) => String(count).padStart(2, '0');

/** `minutes` ahead of UTC as an offset: `+01:00`, `-03:30`, `+00:00`. */
function offsetText(minutes: number): string {
  const ahead = Math.abs(minutes);
  return `${minutes < 0 ? '-' : '+'}${two(Math.floor(ahead / 60))}:${two(ahead % 60)}`;
}

/**
 * Zone-less moment `reading` as that moment in `timeZone` (the browser's when left out), with
 * its offset: `2026-03-12T09:30+01:00` in Berlin. A time the clocks skip when they go forward
 * takes one of the offsets either side of the change.
 */
export function inZone(reading: string, timeZone?: string): string {
  const wanted = Date.parse(`${reading}Z`);
  const offsetAt = (at: number) => clockAt(at, timeZone) - at;
  const offset = offsetAt(wanted - offsetAt(wanted));
  return `${reading}${offsetText(Math.round(offset / 60_000))}`;
}

/** Moment `value` as read on the clock of `timeZone` (the browser's when left out): zone-less. */
export function readingOf(value: string, timeZone?: string): string {
  const at = Date.parse(value);
  return Number.isNaN(at) ? value : new Date(clockAt(at, timeZone)).toISOString().slice(0, 16);
}

/**
 * Whether `value`, a document's value, is what accepting `suggested` would save: the same text, or
 * for a zone-less moment the same moment in the zone of the person looking, `timeZone` (never,
 * when no zone is known).
 */
export function sameValue(suggested: string, value: unknown, timeZone: string | undefined) {
  if (value === suggested) return true;
  if (!isZoneless(suggested) || timeZone === undefined || typeof value !== 'string') return false;
  return Date.parse(inZone(suggested, timeZone)) === Date.parse(value);
}

/** Whether `timeZone` is one this computer knows, such as `Europe/Berlin`. */
export function isTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== 'string' || timeZone === '') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}
