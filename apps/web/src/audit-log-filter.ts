import { addDays } from '@paperstack/ui/lib/calendar-day';
import { isActivity } from '@/audit-activities';
import { pluginOfDoer } from '@/audit-entry';
import { dayOf, dayValue, shortDay } from '@/date-value';
import type { components } from '@/lib/api/schema.gen';
import { isUuid } from '@/uuid';

// The Audit log page's filters as its address carries them: exactly the list call's own
// parameters (`doer`, `activity` repeated, `from`, `to`, `subject`, `causedBy`, `accessToken`), so
// a bookmark or a link sent to another admin opens the same view. The viewer's time zone goes to
// the api as `tz` but never into the address: a shared link means each reader's own days.

type AuditActivity = components['schemas']['AuditActivity'];

/** The audit log's filters, all applying together; an empty one lists everything. */
export interface AuditFilter {
  /** A user id, `me`, `system`, `not_signed_in` or `plugin:<name>` (a plugin's fixed name). */
  doer?: string;
  /** Any of these activities. */
  activities: readonly AuditActivity[];
  /** The first and last day kept (`YYYY-MM-DD`), in the viewer's time zone. */
  from?: string;
  to?: string;
  /** The id of what the entries happened to. */
  subject?: string;
  /** The id of the entry that started them. */
  causedBy?: string;
  /** The id of the access token they were made through. */
  accessToken?: string;
}

/** The audit log with no filter. */
export const noFilter: AuditFilter = { activities: [] };

/** The doers that aren't a user id. */
const fixedDoers: ReadonlySet<string> = new Set(['me', 'system', 'not_signed_in']);

type Query = Record<string, string | string[] | undefined>;

/** Every value of `name` in `query`, in order. */
const valuesOf = (query: Query, name: string): string[] => {
  const value = query[name];
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
};

/** The first value of `name`, lower case, when it is an id (a uuid). */
function idOf(query: Query, name: string): string | undefined {
  const [first] = valuesOf(query, name);
  return first !== undefined && isUuid(first) ? first.toLowerCase() : undefined;
}

/** The `doer` of `query` when it is one the api takes: a fixed doer, a plugin, or a user id. */
function doerIn(query: Query): string | undefined {
  const [doer] = valuesOf(query, 'doer');
  if (doer !== undefined && (fixedDoers.has(doer) || pluginOfDoer(doer) !== undefined)) return doer;
  return idOf(query, 'doer');
}

/** The first value of `name` when it is a real day. */
function dayIn(query: Query, name: string): string | undefined {
  const [first] = valuesOf(query, name);
  return first !== undefined && dayOf(first) ? first : undefined;
}

/** Only the parts of `filter` that hold something. */
export function tidyFilter(filter: AuditFilter): AuditFilter {
  return Object.fromEntries(
    Object.entries(filter).filter(([, value]) => value !== undefined),
  ) as unknown as AuditFilter;
}

/**
 * The filters an Audit log address (its query) holds. What the api would refuse is left out: an
 * unknown activity, a doer or id of the wrong shape, a day that isn't one, a To day before From.
 */
export function readAuditFilter(query: Query): AuditFilter {
  const from = dayIn(query, 'from');
  const to = dayIn(query, 'to');
  return tidyFilter({
    doer: doerIn(query),
    activities: [...new Set(valuesOf(query, 'activity').filter(isActivity))],
    from,
    to: from !== undefined && to !== undefined && to < from ? undefined : to,
    subject: idOf(query, 'subject'),
    causedBy: idOf(query, 'causedBy'),
    accessToken: idOf(query, 'accessToken'),
  });
}

/** Whether `filter` holds anything. */
export function isFiltered(filter: AuditFilter): boolean {
  return Object.keys(auditListQuery(filter, undefined)).length > 0;
}

/**
 * The list call's query for `filter`, in the viewer's time zone `timeZone` when known (it only
 * matters for the days).
 */
export function auditListQuery(
  { doer, activities, from, to, subject, causedBy, accessToken }: AuditFilter,
  timeZone: string | undefined,
) {
  return {
    ...(doer === undefined ? {} : { doer }),
    ...(activities.length === 0 ? {} : { activity: [...activities] }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    ...(subject === undefined ? {} : { subject }),
    ...(causedBy === undefined ? {} : { causedBy }),
    ...(accessToken === undefined ? {} : { accessToken }),
    ...(timeZone === undefined || (from === undefined && to === undefined) ? {} : { tz: timeZone }),
  };
}

/** The Audit log page's address showing `filter`. */
export function auditFilterAddress(filter: AuditFilter): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(auditListQuery(filter, undefined))) {
    for (const each of Array.isArray(value) ? value : [value]) query.append(name, each);
  }
  const text = query.toString();
  return text === '' ? '/settings/audit-log' : `/settings/audit-log?${text}`;
}

/** A period up to today the Dates menu offers, and how many days before today it starts. */
const periods = {
  today: { name: 'Today', back: 0 },
  last7: { name: 'Last 7 days', back: 6 },
  last30: { name: 'Last 30 days', back: 29 },
} as const;

/** One of the Dates menu's periods. */
export type DatePeriod = keyof typeof periods;

/** The periods in the menu's order, with their names. */
export const datePeriods = Object.entries(periods).map(([period, { name }]) => ({
  period: period as DatePeriod,
  name,
}));

/** The first day of `period` when it is `today` (`YYYY-MM-DD`). */
function periodStart(period: DatePeriod, today: string): string {
  const day = dayOf(today);
  return day ? dayValue(addDays(day, -periods[period].back)) : today;
}

/** `filter` keeping the entries of `period` up to `today`, written as its first day and no end. */
export function periodFilter(filter: AuditFilter, period: DatePeriod, today: string): AuditFilter {
  return tidyFilter({ ...filter, from: periodStart(period, today), to: undefined });
}

/** The period `filter`'s days still name on `today`, if any. */
export function periodOf(filter: AuditFilter, today: string | undefined): DatePeriod | undefined {
  if (today === undefined || filter.to !== undefined) return undefined;
  return datePeriods.find(({ period }) => filter.from === periodStart(period, today))?.period;
}

/**
 * The Dates filter in words: a period while its days still match `today` ("Last 7 days"), else
 * its days ("From 12 Oct", "To 2 Oct", "30 Dec 2025 – 2 Jan"), each day's year said unless it is
 * this year; none without days. Without `today` (the page drawn on the server) it never names a
 * period and always says the year.
 */
export function datesLabel(filter: AuditFilter, today: string | undefined): string | undefined {
  const period = periodOf(filter, today);
  if (period) return periods[period].name;
  const year = today === undefined ? undefined : dayOf(today)?.year;
  const from = filter.from === undefined ? undefined : shortDay(filter.from, year);
  const to = filter.to === undefined ? undefined : shortDay(filter.to, year);
  if (from !== undefined && to !== undefined) return `${from} – ${to}`;
  if (from !== undefined) return `From ${from}`;
  return to === undefined ? undefined : `To ${to}`;
}
