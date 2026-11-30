// What AI does for date and time fields: the form their value takes in the instructions, and the
// moment it keeps of an answer. An answer with a zone (`Z` or an offset) is checked with
// PaperStack's own date and time rule as is and kept as that moment, in UTC, so "09:30 CET" stays
// 09:30 CET. One with no zone is checked by the same rule with `Z` added only to check its form,
// and kept as a zone-less moment (see `moments.ts`). A date with no time doesn't fit and is
// dropped, never given 00:00, as is anything else the rule refuses.
import { valueRules } from '@octabyte-io/paperstack-plugin-sdk';

/** The form a date and time field's value takes, as the instructions say it. */
export const dateTimeForm =
  'date and time: YYYY-MM-DDTHH:MM, then the zone the document states, such as Z or +01:00, or no zone when it states none; only when the text gives both the date and the time';

/** A zone at the end of a date and time: `Z` or an offset such as `+01:00`. */
const zoned = /T[^Z+-]*(?:Z|[+-][^+-]*)$/u;

/** A moment the rule answered, in UTC (`2026-03-12T09:30:00.000Z`), as a zone-less moment. */
const asReading = (utc: string) => utc.slice(0, 16);

/**
 * The moment `answered` gives a date and time field, checked as above: in UTC with a zone, a
 * zone-less moment without; none when it doesn't fit.
 */
export function momentValueOf(answered: string): string | undefined {
  const value = answered.trim();
  const withZone = zoned.test(value);
  const read = valueRules.date_time.safeParse(withZone ? value : `${value}Z`);
  if (!read.success || read.data === null) return undefined;
  return withZone ? read.data : asReading(read.data);
}
