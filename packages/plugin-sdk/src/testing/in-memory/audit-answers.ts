// The organization's audit log, as the real api lists it: newest first with real cursors, narrowed
// by every filter, a started entry folded under its starter, and nothing a plugin may not see. The
// entries themselves are kept simply (see `audit-trail.ts`).
import { type Answer, createdCursor, cursorOf, pageOf } from './answer.js';
import type { KeptEntry } from './audit-trail.js';
import { dayStartIn, nextDay } from '@paperstack/document-rules';

import { timeZoneOf } from './days.js';
import { Refusal, validationFailed } from './refusal.js';
import { compare } from './seen.js';
import { type Caller, isId, type World } from './world.js';

const auditEntryNotFound = () =>
  new Refusal('audit_entry_not_found', 'This audit entry does not exist or you cannot see it.');

/** Whether `caller` sees `entry`: a plugin none about a limited document or folder, as they are now. */
const seenBy = (world: World, caller: Caller, entry: KeptEntry) =>
  caller.kind === 'person' || world.pluginsMaySeeNow(entry.subject);

/** An entry as answers give it: what the test environment keeps, and nothing of a request. */
const entryAnswer = (entry: KeptEntry) => ({
  id: entry.id,
  happenedAt: entry.happenedAt.shown,
  activity: entry.activity,
  doer: entry.doer,
  subject: entry.subject,
  causedBy: entry.causedBy,
  startedCount: entry.startedCount,
  details: {},
  ip: null,
  userAgent: null,
  browser: null,
  os: null,
  accessToken: null,
  throughPlugin: entry.throughPlugin,
  fromCommandLine: false,
});

const plainDay = /^\d{4}-\d{2}-\d{2}$/u;

/** A day `YYYY-MM-DD` sent as `name`, or `400 validation_failed` on it. */
function dayOf(query: Readonly<Record<string, unknown>>, name: 'from' | 'to'): string | undefined {
  const sent = query[name];
  if (typeof sent !== 'string') return undefined;
  const at = new Date(`${sent}T00:00:00Z`);
  if (!plainDay.test(sent) || Number.isNaN(at.getTime()) || !at.toISOString().startsWith(sent)) {
    throw validationFailed([
      { field: name, message: 'Send a day as YYYY-MM-DD, such as 2026-10-31.' },
    ]);
  }
  return sent;
}

/** Whether `entry` was done by `doer`, as the list's `doer` filter reads it. */
function doneBy(entry: KeptEntry, doer: string, caller: Caller): boolean {
  // No one changes things signed out in the test environment.
  if (doer === 'not_signed_in') return false;
  if (doer === 'system') return entry.doer.kind === 'system';
  if (doer.startsWith('plugin:')) {
    return entry.doer.kind === 'plugin' && entry.doer.pluginName === doer.slice('plugin:'.length);
  }
  const userId = doer === 'me' ? (caller.kind === 'person' ? caller.user.id : null) : doer;
  return entry.doer.kind === 'person' && userId !== null && entry.doer.userId === userId;
}

const listAuditEntries: Answer = ({ world, caller, query }) => {
  const cursor = cursorOf(query, createdCursor.read);
  const zone = timeZoneOf(query);
  const from = dayOf(query, 'from');
  const to = dayOf(query, 'to');
  if (from !== undefined && to !== undefined && from > to) {
    throw validationFailed([{ field: 'from', message: 'Must not be after `to`.' }]);
  }
  const fromAt = from === undefined ? undefined : dayStartIn(from, zone);
  const toAt = to === undefined ? undefined : dayStartIn(nextDay(to), zone);
  const activities = query.activity as readonly string[] | undefined;
  const lower = (key: string) => (typeof query[key] === 'string' ? query[key].toLowerCase() : '');
  const matches = (entry: KeptEntry) => {
    const at = Date.parse(entry.happenedAt.shown);
    return (
      seenBy(world, caller, entry) &&
      (typeof query.doer !== 'string' || doneBy(entry, query.doer, caller)) &&
      (activities === undefined || activities.includes(entry.activity)) &&
      (fromAt === undefined || at >= fromAt) &&
      (toAt === undefined || at < toAt) &&
      (query.subject === undefined || entry.subject.id === lower('subject')) &&
      // The test environment keeps no work done through an access token.
      query.accessToken === undefined
    );
  };
  const byId = new Map(world.auditEntries.map((entry) => [entry.id, entry]));
  const listed = (entry: KeptEntry) => {
    if (query.causedBy !== undefined) return entry.causedBy === lower('causedBy');
    const starter = entry.causedBy === null ? undefined : byId.get(entry.causedBy);
    return starter === undefined || !matches(starter);
  };
  const rows = world.auditEntries
    .filter((entry) => matches(entry) && listed(entry))
    .filter(
      (entry) =>
        !cursor ||
        compare(cursor.createdAt, entry.happenedAt.exact) > 0 ||
        (cursor.createdAt === entry.happenedAt.exact && compare(cursor.id, entry.id) > 0),
    )
    .toSorted((a, b) => compare(b.happenedAt.exact, a.happenedAt.exact) || compare(b.id, a.id));
  return {
    status: 200,
    body: pageOf(rows, query.limit as number, entryAnswer, (last) =>
      createdCursor.encode({ createdAt: last.happenedAt.exact, id: last.id }),
    ),
  };
};

const getAuditEntry: Answer = ({ world, caller, path }) => {
  const id = path.id ?? '';
  const entry = isId(id)
    ? world.auditEntries.find((kept) => kept.id === id.toLowerCase())
    : undefined;
  if (!entry || !seenBy(world, caller, entry)) throw auditEntryNotFound();
  // Kept simply: the test environment keeps no record of an event's delivery.
  return {
    status: 200,
    body: { ...entryAnswer(entry), event: { kept: false, name: entry.eventName } },
  };
};

export const auditAnswers: Readonly<Record<string, Answer>> = { listAuditEntries, getAuditEntry };
