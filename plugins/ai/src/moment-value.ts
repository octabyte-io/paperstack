// A date and time field's value in the "AI suggestions" card, on the person's own clock (their
// browser's time zone): shown in their language with the medium date and short time the app uses,
// a zone-less moment followed by "(your time)" as it becomes a moment only in their zone; Edit's
// date and time picker holding it on their clock; and what Accept sends, a zone-less moment turned
// into that moment in their zone with its offset, a zoned one as it is.
import { inZone, isZoneless, readingOf } from './moments.js';
import type { ShownField } from './use-suggestions.js';

/** Whether `field` is a date and time field. */
export const isMomentField = (field: ShownField) => field.type === 'date_time';

/** The browser's time zone, such as `Europe/Berlin`: the person looking's. */
const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** What the section's calls send of the person looking: their time zone. */
export const lookingFrom = () => ({ timeZone: browserTimeZone() });

/** Moment `value` in `language` and the browser's zone: "12 Mar 2026, 09:30 (your time)". */
export function shownMoment(value: string, language: string): string {
  const zoneless = isZoneless(value);
  const at = Date.parse(zoneless ? `${value}Z` : value);
  if (Number.isNaN(at)) return value;
  const shown = new Intl.DateTimeFormat(language, {
    dateStyle: 'medium',
    timeStyle: 'short',
    ...(zoneless ? { timeZone: 'UTC' } : {}),
  })
    .format(at)
    // Some locales put a narrow no-break space before AM/PM; a plain space reads the same.
    .replace(/\u202f/gu, ' ');
  return zoneless ? `${shown} (your time)` : shown;
}

/** Moment `value` as Edit's date and time picker holds it: on the browser's clock. */
export const momentDraftOf = (value: string) => (isZoneless(value) ? value : readingOf(value));

/** Moment `value` as Accept sends it: a zone-less one in the browser's zone, with its offset. */
const momentToSend = (value: string) => (isZoneless(value) ? inZone(value) : value);

/** Value `value` of `field` as it is sent: a zone-less moment in the person's zone. */
export const valueToSend = (field: ShownField, value: string) =>
  isMomentField(field) && value !== '' ? momentToSend(value) : value;
