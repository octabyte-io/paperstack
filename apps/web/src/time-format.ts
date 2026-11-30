/** Where the viewer is: their locale and time zone (the browser's own when left out). */
export interface ViewerPlace {
  locale?: string;
  timeZone?: string;
}

/** A moment's day in the viewer's words, with its year: "11 Nov 2026" (en-GB), "Nov 11, 2026" (en-US). */
export function formatDate(at: string | Date, { locale, timeZone }: ViewerPlace = {}): string {
  return new Intl.DateTimeFormat(locale, { timeZone, dateStyle: 'medium' }).format(new Date(at));
}

/** The calendar day `date` falls on in `timeZone`, as a number of days since 1970-01-01. */
function dayNumber(date: Date, timeZone: string | undefined): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((each) => each.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day')) / 86_400_000;
}

/** The year `date` falls in for `timeZone`. */
function yearOf(date: Date, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric' }).format(date);
}

/**
 * A moment (a document's upload, a sign-in, an invite) in short words for a list (`label`: "Just
 * now", "Today, 10:02 AM", "Yesterday, 4:21 PM", "Oct 6", "Dec 3, 2025") and in full for its
 * tooltip (`full`), counted from `now` in the viewer's locale and time zone.
 */
export function formatMoment(
  at: string | Date,
  now: Date,
  { locale, timeZone }: ViewerPlace = {},
): { label: string; full: string } {
  const date = new Date(at);
  // Some locales put a narrow no-break space before AM/PM; a plain space reads (and tests) the same.
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone, ...options }).format(date).replace(/\u202f/g, ' ');
  const full = format({ dateStyle: 'medium', timeStyle: 'short' });
  const time = () => format({ hour: 'numeric', minute: '2-digit' });
  const daysAgo = dayNumber(now, timeZone) - dayNumber(date, timeZone);

  let label: string;
  if (now.getTime() - date.getTime() < 60_000) label = 'Just now';
  else if (daysAgo === 0) label = `Today, ${time()}`;
  else if (daysAgo === 1) label = `Yesterday, ${time()}`;
  else if (yearOf(date, timeZone) === yearOf(now, timeZone))
    label = format({ month: 'short', day: 'numeric' });
  else label = format({ month: 'short', day: 'numeric', year: 'numeric' });
  return { label, full };
}

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/** How long ago `at` was, counted from `now`, in words: "just now", "5 minutes ago", "2 hours ago". */
export function formatAgo(at: string | Date, now: Date): string {
  const elapsed = now.getTime() - new Date(at).getTime();
  const count = (amount: number, unit: string) =>
    `${String(amount)} ${unit}${amount === 1 ? '' : 's'} ago`;
  if (elapsed < minute) return 'just now';
  if (elapsed < hour) return count(Math.floor(elapsed / minute), 'minute');
  if (elapsed < day) return count(Math.floor(elapsed / hour), 'hour');
  return count(Math.floor(elapsed / day), 'day');
}

/**
 * A calendar day (`YYYY-MM-DD`, already the viewer's) in words for a line, seen from `now` in the
 * viewer's time zone and written in their locale: "today", "yesterday", "on Oct 22", "on Dec 3,
 * 2025".
 */
export function formatDay(day: string, now: Date, { locale, timeZone }: ViewerPlace = {}): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const asDate = new Date(Date.UTC(year, month - 1, date));
  const daysAgo = dayNumber(now, timeZone) - asDate.getTime() / 86_400_000;
  if (daysAgo === 0) return 'today';
  if (daysAgo === 1) return 'yesterday';
  const shown = new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    ...(String(year) === yearOf(now, timeZone) ? {} : { year: 'numeric' }),
  }).format(asDate);
  return `on ${shown}`;
}
