import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { day } from '../clock/days.js';
import type { Queryable } from '../database/database.js';
import { auditEntries, doneMarkStates, eventDoneMarks, events } from '../database/schema/index.js';
import type { Activity } from '../audit/activities.js';
import { eventOfActivity } from './activity-events.js';
import { pluginOfHandler } from './event-handler.js';
import { EventEnvelope, type EventName } from './event-shapes.js';
import { eventKeepDays } from './event-sweep.js';
import { envelopeOf } from './stored-event.js';

/**
 * One handler's line for an event: its state, each try (time and error), the next try and last
 * error; for a plugin's line, the plugin's display name, and whether it gave up (`lastError` then
 * says why).
 */
const HandlerLine = z.object({
  name: z.string(),
  displayName: z
    .string()
    .nullable()
    .describe("The plugin's display name for a plugin's handler (`plugin:<name>`); else empty."),
  state: z.enum(doneMarkStates),
  tries: z.array(z.object({ at: z.iso.datetime(), error: z.string().nullable() })),
  nextTryAt: z.iso.datetime().nullable(),
  lastError: z.string().nullable(),
  gaveUp: z.boolean().describe('Whether the handler gave up, failing the event at once.'),
});

/**
 * The event an audit entry sent: `null` when its activity sends none; `{ kept: false, name }` when
 * it sent one that is no longer kept; otherwise the whole stored event (envelope and data) with
 * how its delivery is going. `status` is `failed` as soon as one handler gave up, else
 * `trying_again` while one retries, `waiting` until every handler is done, `delivered` once all are
 * done, and `nobody_listens` when no handler wants it (or every one that did was removed, its line
 * `dropped`). `savedAt` is when it was saved (its
 * `happenedAt`); `finishedAt` and `keptUntil` stay empty until every handler is done or failed.
 */
export const EntryEvent = z
  .discriminatedUnion('kept', [
    z.object({ kept: z.literal(false), name: EventEnvelope.shape.name }),
    EventEnvelope.extend({
      kept: z.literal(true),
      data: z.record(z.string(), z.unknown()),
      status: z.enum(['waiting', 'trying_again', 'delivered', 'failed', 'nobody_listens']),
      savedAt: z.iso.datetime(),
      finishedAt: z.iso.datetime().nullable(),
      keptUntil: z.iso.datetime().nullable(),
      handlers: z.array(HandlerLine),
    }),
  ])
  .nullable()
  .meta({ id: 'AuditEntryEvent' });

export type EntryEvent = z.infer<typeof EntryEvent>;

type HandlerLine = z.infer<typeof HandlerLine>;

/**
 * An event's status, from whether the worker read it yet and its handlers' lines. A dropped line
 * (its handler was removed from the worker) counts for nothing.
 */
function statusOf(read: boolean, handlers: readonly HandlerLine[]) {
  if (!read) return 'waiting';
  const states = new Set(handlers.map(({ state }) => state).filter((state) => state !== 'dropped'));
  if (states.size === 0) return 'nobody_listens';
  if (states.has('failed')) return 'failed';
  if (states.has('trying_again')) return 'trying_again';
  return states.has('waiting') ? 'waiting' : 'delivered';
}

/**
 * The event entry `entryId` (of `activity`, in `organizationId`) sent, as {@link EntryEvent}. A
 * plugin's line is named by `displayNameOf` (the plugins folder), else by the name its latest audit
 * entry gave it (a plugin no longer in the folder), else by its fixed name.
 */
export async function eventOfEntry(
  db: Queryable,
  organizationId: string,
  entryId: string,
  activity: Activity,
  displayNameOf: (pluginName: string) => string | undefined,
): Promise<EntryEvent> {
  const name: EventName | null = eventOfActivity[activity];
  if (name === null) return null;
  const [event] = await db
    .select()
    .from(events)
    .where(and(eq(events.auditEntryId, entryId), eq(events.organizationId, organizationId)));
  if (!event) return { kept: false, name };
  const marks = await db
    .select()
    .from(eventDoneMarks)
    .where(eq(eventDoneMarks.eventId, event.id))
    .orderBy(asc(eventDoneMarks.handler));
  const handlers = await Promise.all(
    marks.map(async (mark) => ({
      name: mark.handler,
      displayName: await pluginDisplayName(db, organizationId, mark.handler, displayNameOf),
      state: mark.state,
      tries: mark.tries,
      nextTryAt: mark.nextTryAt?.toISOString() ?? null,
      lastError: mark.lastError,
      gaveUp: mark.gaveUp,
    })),
  );
  const envelope = envelopeOf(event);
  return {
    kept: true,
    ...envelope,
    status: statusOf(event.readAt !== null, handlers),
    savedAt: envelope.happenedAt,
    finishedAt: event.finishedAt?.toISOString() ?? null,
    keptUntil:
      event.finishedAt && new Date(event.finishedAt.getTime() + eventKeepDays * day).toISOString(),
    handlers,
  };
}

/** The display name of the plugin whose handler is `handler`; `null` for any other handler. */
async function pluginDisplayName(
  db: Queryable,
  organizationId: string,
  handler: string,
  displayNameOf: (pluginName: string) => string | undefined,
): Promise<string | null> {
  const name = pluginOfHandler(handler);
  if (name === undefined) return null;
  const found = displayNameOf(name);
  if (found !== undefined) return found;
  const [latest] = await db
    .select({ name: auditEntries.subjectName })
    .from(auditEntries)
    .where(
      and(
        eq(auditEntries.organizationId, organizationId),
        eq(auditEntries.subjectKind, 'plugin'),
        eq(auditEntries.subjectId, name),
      ),
    )
    .orderBy(desc(auditEntries.happenedAt))
    .limit(1);
  return latest?.name ?? name;
}
