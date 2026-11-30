import { and, eq, inArray, isNull, notExists } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Transaction } from '../database/database.js';
import { eventDoneMarks, events } from '../database/schema/index.js';
import { pluginHandlerName } from './event-handler.js';

/** A done mark's states while its handler still has the event to do. */
const notDone = ['waiting', 'trying_again'] as const;

/**
 * Drops, in `tx` (the transaction turning plugin `name` off or uninstalling it), every done mark of
 * the plugin in organization `organizationId` still waiting or trying again, at `now`, and finishes
 * each event left with nothing to do. A mark whose try is running now is locked and left: the try
 * finishes, and the worker drops the mark then unless it worked (ADR 0067: off means off).
 */
export async function dropPluginMarks(
  tx: Transaction,
  organizationId: string,
  name: string,
  now: Date,
): Promise<void> {
  const handler = pluginHandlerName(name);
  const open = tx
    .select({ eventId: eventDoneMarks.eventId })
    .from(eventDoneMarks)
    .innerJoin(events, eq(events.id, eventDoneMarks.eventId))
    .where(
      and(
        eq(eventDoneMarks.handler, handler),
        inArray(eventDoneMarks.state, notDone),
        eq(events.organizationId, organizationId),
      ),
    )
    .for('update', { of: eventDoneMarks, skipLocked: true });
  const dropped = await tx
    .update(eventDoneMarks)
    .set({ state: 'dropped', nextTryAt: null, finishedAt: now })
    .where(and(eq(eventDoneMarks.handler, handler), inArray(eventDoneMarks.eventId, open)))
    .returning({ eventId: eventDoneMarks.eventId });
  if (dropped.length === 0) return;
  // A later statement, so it sees the marks just dropped as closed.
  const justDropped = tx
    .select({ eventId: eventDoneMarks.eventId })
    .from(eventDoneMarks)
    .where(
      and(
        eq(eventDoneMarks.handler, handler),
        eq(eventDoneMarks.state, 'dropped'),
        eq(eventDoneMarks.finishedAt, now),
      ),
    );
  const other = alias(eventDoneMarks, 'other');
  await tx
    .update(events)
    .set({ finishedAt: now })
    .where(
      and(
        inArray(events.id, justDropped),
        isNull(events.finishedAt),
        notExists(
          tx
            .select({ eventId: other.eventId })
            .from(other)
            .where(and(eq(other.eventId, events.id), inArray(other.state, notDone))),
        ),
      ),
    );
}
