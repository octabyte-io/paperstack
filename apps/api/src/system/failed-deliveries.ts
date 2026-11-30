import { HttpStatus, Injectable } from '@nestjs/common';
import { and, count, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ProblemException } from '../api-pattern/problem.js';
import { organizationSubject } from '../audit/organization-subject.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Database, type Transaction } from '../database/database.js';
import { documents, eventDoneMarks, events } from '../database/schema/index.js';
import { pluginOfHandler } from '../events/event-handler.js';
import { EVENTS_CHANNEL } from '../events/events-channel.js';
import { PluginStandings, type StandingPlugin } from '../plugins/plugin-standings.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { failedCursor, type FailedItemsQuery, noLongerFailed } from './failed-queue-items.js';
import type { FailedDeliveryItem, FailedQueueItemPage, RetriedFailed } from './system.schemas.js';

/** Most marks one statement reopens by id, keeping its parameters well below Postgres's limit. */
const idsPerStatement = 10_000;

/** A failed delivery's id: its event's id and its handler's fixed name, `<event id>:<handler>`. */
const itemIdOf = (eventId: string, handler: string) => `${eventId}:${handler}`;

/** The event id and handler a delivery's id names, or nothing for an id no delivery has. */
function deliveryOf(item: string): { eventId: string; handler: string } | undefined {
  const at = item.indexOf(':');
  const eventId = item.slice(0, at);
  const handler = item.slice(at + 1);
  return at > 0 && handler !== '' && z.uuid().safeParse(eventId).success
    ? { eventId, handler }
    : undefined;
}

/** When a line failed, to the millisecond, so it orders and pages as its item says. */
const failedAtOf = sql<Date>`date_trunc('milliseconds', ${eventDoneMarks.finishedAt})`.mapWith(
  eventDoneMarks.finishedAt,
);

/** Where a line is a failed delivery of an event of `organizationId`. */
const failedIn = (organizationId: string): SQL | undefined =>
  and(eq(eventDoneMarks.state, 'failed'), eq(events.organizationId, organizationId));

/** The refusal of a Retry for plugin `name`'s delivery while the plugin isn't on. */
function pluginOff(name: string, found: StandingPlugin | undefined): ProblemException {
  const displayName = found?.displayName ?? name;
  const standing = found?.standing === 'held_off' ? 'held_off' : 'off';
  return new ProblemException(
    HttpStatus.CONFLICT,
    'delivery_plugin_off',
    `Can’t retry: ${displayName} is ${standing === 'off' ? 'off' : 'held off'}. Turn it on first.`,
    { members: { plugin: { name, displayName, standing } } },
  );
}

/** Whether a line of `handler` may be retried now: a built-in handler's always, a plugin's while it is on. */
const mayRetry = (handler: string, standings: ReadonlyMap<string, StandingPlugin>) => {
  const plugin = pluginOfHandler(handler);
  return plugin === undefined || standings.get(plugin)?.standing === 'on';
};

/**
 * The failed event deliveries of Settings → System, across every handler, built-in and plugin, and
 * their Retry (ADR 0140). A Retry puts the handler's line back to waiting with 5 fresh tries and
 * its gave-up mark cleared, and makes the event unfinished again, so its 30-day keep starts over
 * once it finishes (ADR 0049). The worker takes each (document, handler) line's oldest open event
 * first, so the retried one goes ahead of that document's newer events still waiting for the
 * handler, but after those already delivered: it may arrive after newer events. A delivery for a
 * plugin that is off, held off or no longer installed can't be retried. A retry sends no event; it
 * wakes the worker the way a new event does.
 */
@Injectable()
export class FailedDeliveries {
  constructor(
    private readonly database: Database,
    private readonly recorder: AuditRecorder,
    private readonly standings: PluginStandings,
  ) {}

  /** A page of the failed deliveries of events in `organizationId`, newest first. */
  async list(
    organizationId: string,
    { cursor, limit }: FailedItemsQuery,
  ): Promise<FailedQueueItemPage> {
    const after = cursor && deliveryOf(cursor.id);
    const [rows, [all], standings] = await Promise.all([
      this.database.db
        .select({
          eventId: eventDoneMarks.eventId,
          handler: eventDoneMarks.handler,
          event: events.name,
          subjectKind: events.subjectKind,
          documentId: documents.id,
          title: documents.title,
          reason: eventDoneMarks.lastError,
          tries: sql<number>`jsonb_array_length(${eventDoneMarks.tries})::int`,
          failedAt: failedAtOf,
          gaveUp: eventDoneMarks.gaveUp,
        })
        .from(eventDoneMarks)
        .innerJoin(events, eq(events.id, eventDoneMarks.eventId))
        .leftJoin(
          documents,
          and(
            eq(events.subjectKind, 'document'),
            eq(documents.organizationId, events.organizationId),
            sql`${documents.id} = case when pg_input_is_valid(${events.subjectId}, 'uuid') then ${events.subjectId}::uuid end`,
          ),
        )
        .where(
          and(
            failedIn(organizationId),
            cursor &&
              (after
                ? sql`(${failedAtOf}, ${eventDoneMarks.eventId}, ${eventDoneMarks.handler}) < (${new Date(cursor.failedAt).toISOString()}::timestamptz, ${after.eventId}::uuid, ${after.handler})`
                : sql`false`),
          ),
        )
        .orderBy(desc(failedAtOf), desc(eventDoneMarks.eventId), desc(eventDoneMarks.handler))
        .limit(limit + 1),
      this.database.db
        .select({ total: count() })
        .from(eventDoneMarks)
        .innerJoin(events, eq(events.id, eventDoneMarks.eventId))
        .where(failedIn(organizationId)),
      this.standings.of(organizationId),
    ]);
    const page = rows.slice(0, limit);
    const items = page.map((row): FailedDeliveryItem => {
      const plugin = pluginOfHandler(row.handler);
      return {
        kind: 'delivery',
        id: itemIdOf(row.eventId, row.handler),
        eventId: row.eventId,
        event: row.event,
        handler: row.handler,
        pluginDisplayName:
          plugin === undefined ? null : (standings.get(plugin)?.displayName ?? plugin),
        subjectKind: row.subjectKind,
        documentId: row.documentId,
        title: row.title,
        reason: row.reason ?? '',
        tries: row.tries,
        failedAt: row.failedAt.toISOString(),
        gaveUp: row.gaveUp,
      };
    });
    const last = page.at(-1);
    return {
      items,
      nextCursor:
        rows.length > limit && last
          ? failedCursor.encode({
              failedAt: last.failedAt.getTime(),
              id: itemIdOf(last.eventId, last.handler),
            })
          : null,
      total: all?.total ?? 0,
    };
  }

  /**
   * Retries the failed delivery `item`, recorded as `event.delivery_retried` about the
   * organization, naming the event, its handler and its document. `409 no_longer_failed` when it
   * isn't a failed delivery of the caller's organization (any more); `409 delivery_plugin_off` when
   * it is a plugin's that isn't on.
   */
  async retry(signedIn: SignedInContext, item: string): Promise<void> {
    const { organizationId } = signedIn.membership;
    const delivery = deliveryOf(item);
    if (!delivery) throw noLongerFailed();
    const plugin = pluginOfHandler(delivery.handler);
    const standings =
      plugin === undefined
        ? new Map<string, StandingPlugin>()
        : await this.standings.of(organizationId);
    await this.database.db.transaction(async (tx) => {
      const [found] = await tx
        .select({
          event: events.name,
          subjectKind: events.subjectKind,
          subjectId: events.subjectId,
        })
        .from(eventDoneMarks)
        .innerJoin(events, eq(events.id, eventDoneMarks.eventId))
        .where(
          and(
            failedIn(organizationId),
            eq(eventDoneMarks.eventId, delivery.eventId),
            eq(eventDoneMarks.handler, delivery.handler),
          ),
        )
        .for('update', { of: eventDoneMarks });
      if (!found) throw noLongerFailed();
      if (plugin !== undefined && !mayRetry(delivery.handler, standings)) {
        throw pluginOff(plugin, standings.get(plugin));
      }
      await reopen(tx, organizationId, [delivery.handler], delivery.eventId);
      await this.recorder.record(tx, signedIn, {
        activity: 'event.delivery_retried',
        subject: await organizationSubject(tx, organizationId),
        details: {
          event: delivery.eventId,
          eventName: found.event,
          handler: delivery.handler,
          ...(found.subjectKind === 'document' && { document: found.subjectId }),
        },
      });
    });
  }

  /**
   * Retries every failed delivery of events in the caller's organization, as {@link retry} does
   * each, skipping those of a plugin that isn't on, recorded as one `queue.failed_retried` about
   * the organization with both counts.
   */
  async retryAll(signedIn: SignedInContext): Promise<RetriedFailed> {
    const { organizationId } = signedIn.membership;
    const standings = await this.standings.of(organizationId);
    return this.database.db.transaction(async (tx) => {
      const byHandler = await tx
        .select({ handler: eventDoneMarks.handler, failed: count() })
        .from(eventDoneMarks)
        .innerJoin(events, eq(events.id, eventDoneMarks.eventId))
        .where(failedIn(organizationId))
        .groupBy(eventDoneMarks.handler);
      const handlers = byHandler
        .map(({ handler }) => handler)
        .filter((handler) => mayRetry(handler, standings));
      const retried = await reopen(tx, organizationId, handlers);
      const failed = byHandler.reduce((sum, { failed: n }) => sum + n, 0);
      const counts = { retried, skipped: Math.max(failed - retried, 0) };
      await this.recorder.record(tx, signedIn, {
        activity: 'queue.failed_retried',
        subject: await organizationSubject(tx, organizationId),
        details: { queue: 'event-deliveries', ...counts },
      });
      return counts;
    });
  }
}

/**
 * Puts the failed lines of `handlers` for events of `organizationId` (only event `eventId`'s when
 * given) back to waiting with 5 fresh tries and no gave-up mark, makes their events unfinished
 * again, and wakes the worker once `tx` commits. Answers how many it reopened.
 */
async function reopen(
  tx: Transaction,
  organizationId: string,
  handlers: readonly string[],
  eventId?: string,
): Promise<number> {
  if (handlers.length === 0) return 0;
  const reopened = await tx
    .update(eventDoneMarks)
    .set({ state: 'waiting', tries: [], nextTryAt: null, finishedAt: null, gaveUp: false })
    .where(
      and(
        eq(eventDoneMarks.state, 'failed'),
        inArray(eventDoneMarks.handler, [...handlers]),
        eventId === undefined ? undefined : eq(eventDoneMarks.eventId, eventId),
        inArray(
          eventDoneMarks.eventId,
          tx
            .select({ id: events.id })
            .from(events)
            .where(eq(events.organizationId, organizationId)),
        ),
      ),
    )
    .returning({ eventId: eventDoneMarks.eventId });
  const eventIds = [...new Set(reopened.map((mark) => mark.eventId))];
  for (let at = 0; at < eventIds.length; at += idsPerStatement) {
    await tx
      .update(events)
      .set({ finishedAt: null })
      .where(inArray(events.id, eventIds.slice(at, at + idsPerStatement)));
  }
  if (reopened.length > 0) await tx.execute(sql`select pg_notify(${EVENTS_CHANNEL}, '')`);
  return reopened.length;
}
