// When a day starts in a time zone, worked out here from the platform's time zone data, the same
// data that checks `tz`, so a zone a list accepts is always one it can judge days in.

const hour = 3_600_000;

/** What a refusal of an unknown time zone (`tz`) says. */
export const unknownTimeZoneMessage = 'Send a known IANA time zone, like Europe/Berlin.';

/** Whether the platform knows `zone` as an IANA time zone name, such as `Europe/Berlin`. */
export function isKnownTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The calendar day and time of day `at` (milliseconds since 1970) shows in `zone`, read as UTC. */
function wallClock(at: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(new Date(at));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((found) => found.type === type)?.value ?? '0');
  const wall = new Date(0);
  wall.setUTCFullYear(part('year'), part('month') - 1, part('day'));
  wall.setUTCHours(part('hour'), part('minute'), part('second'));
  return wall.getTime();
}

/**
 * The first moment (milliseconds since 1970) of `day` (`YYYY-MM-DD`) in the IANA zone `zone`: its
 * midnight, or, when the clocks skip midnight that day, the moment they jump to.
 */
export function dayStartIn(day: string, zone: string): number {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const midnight = new Date(0);
  midnight.setUTCFullYear(year, month - 1, date);
  const local = midnight.getTime();
  // The zone's offsets either side of that midnight: each gives a moment showing midnight, unless
  // the clocks skipped it. The earliest moment showing that day (at or after midnight) is its start.
  const offsets = new Set(
    [-14 * hour, 0, 14 * hour].map((by) => wallClock(local + by, zone) - (local + by)),
  );
  const starts = [...offsets]
    .map((offset) => local - offset)
    .filter((at) => wallClock(at, zone) >= local && wallClock(at, zone) < local + 24 * hour)
    .sort((a, b) => a - b);
  return starts[0] ?? local - (wallClock(local, zone) - local);
}

/** The day after `value` (`YYYY-MM-DD`), as `YYYY-MM-DD` (year 10000 for the last day there is). */
export function nextDay(value: string): string {
  const [year = 0, month = 1, date = 1] = value.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, date + 1));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(next.getUTCFullYear())}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}
