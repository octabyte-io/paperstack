import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { eventRetries, retryWaitMs } from '@paperstack/limits';
import { and, asc, eq, inArray, isNull, lt, lte, notExists, notInArray, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { stopwatch } from '@paperstack/error-reports';
import { Clock } from '../clock/clock.js';
import { repeat } from '../clock/repeat.js';
import { Database, type Transaction } from '../database/database.js';
import { describeError } from '../database/describe-error.js';
import { errorText } from '../logging/logged-error.js';
import { KeptListen } from '../database/kept-listen.js';
import { ErrorReporter } from '../error-reports/error-reporter.js';
import { runUnderRequestId } from '../logging/request-context.js';
import { pluginFailure } from '../error-reports/plugin-failure.js';
import { WorkMetrics, type WorkOutcome } from '../metrics/work-metrics.js';
import { eventDoneMarks, events, type HandlerTry } from '../database/schema/index.js';
import { DeliveryTimings } from './delivery-timings.js';
import {
  checkHandlers,
  EVENT_HANDLERS,
  type EventHandler,
  HandlerGaveUp,
  type NewEvent,
} from './event-handler.js';
import { holdEventReading } from './event-reading.js';
import { EVENTS_CHANNEL } from './events-channel.js';
import { SentEvents } from './sent-events.js';
import { checkedEvent } from './stored-event.js';

/** What a handler choosing which events to hear is shown of each new one. */
const newEventColumns = {
  id: events.id,
  name: events.name,
  organizationId: events.organizationId,
  happenedAt: events.happenedAt,
  pluginsMaySee: events.pluginsMaySee,
  doerPluginName: events.doerPluginName,
} satisfies Record<keyof NewEvent, unknown>;

/** The fields of a delivery's ending line: which event and handler, its try and how long it took. */
interface DeliveryLine {
  eventId: string;
  handler: string;
  attempt: number;
  durationMs: number;
}

/** A done mark's states while its handler still has the event to do. */
const notDone = ['waiting', 'trying_again'] as const;

/** How many lines one worker delivers at once, so one slow handler or document holds up no other. */
const lines = 4;

/** How many new events one read takes at a time. */
const readBatch = 500;

/** Most done marks in one insert, keeping its parameters well below Postgres's limit. */
const marksPerInsert = 1000;

/**
 * Delivers saved events to the worker's handlers (see the ADRs on events waiting in PostgreSQL and
 * handlers listed by hand). Woken by the recorder's `NOTIFY`, and checking on its own every
 * backstop interval, it first reads new events ("not read yet, by id", never "after the last one",
 * so an event that commits late is read late but never skipped) and makes one done mark per
 * handler that wants and hears each (a plugin's handler hears only some: see its `hearing`); an
 * event no handler hears is finished at once. Then each of its lines
 * takes a (document, handler) line no other worker has (`FOR UPDATE SKIP LOCKED`) and hands its
 * oldest not-done event to the handler. A try that throws or passes the try limit is a failed try,
 * tried again after a wait doubling from the first retry wait; after the last, the event is failed
 * for that handler only, at once when the handler gave up. A failed try of an event its handler
 * no longer hears (its plugin was turned off meanwhile) is dropped instead. An event is finished
 * once every done mark is done, failed or dropped.
 */
@Injectable()
export class EventDelivery implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('EventDelivery');
  private readonly byName: ReadonlyMap<string, EventHandler>;
  /** Settles when the lines are next woken. */
  private woken!: Promise<void>;
  private wakeLines!: () => void;
  private running: Promise<void>[] = [];
  private reading: Promise<void> = Promise.resolve();
  private readQueued = false;
  /** The recorder's wake-ups; without them, the backstop still finds every event. */
  private readonly wakeUps: KeptListen;
  private stopBackstop: (() => void) | undefined;
  private readonly retryTimers = new Set<NodeJS.Timeout>();
  private stopping: Promise<void> | undefined;

  /** Whether the worker is stopping, so nothing new starts. */
  private stopped(): boolean {
    return this.stopping !== undefined;
  }

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    private readonly timings: DeliveryTimings,
    private readonly sentEvents: SentEvents,
    private readonly metrics: WorkMetrics,
    private readonly reports: ErrorReporter,
    @Inject(EVENT_HANDLERS) private readonly handlers: readonly EventHandler[],
  ) {
    this.byName = new Map(handlers.map((handler) => [handler.name, handler]));
    this.renewWake();
    this.wakeUps = new KeptListen(
      database,
      EVENTS_CHANNEL,
      () => {
        this.readNew();
      },
      this.logger,
      {
        lost: 'Lost the connection that wakes event delivery',
        failed: 'Could not listen for new events',
      },
    );
  }

  onModuleInit(): void {
    checkHandlers(this.handlers);
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.dropMarksOfRemovedHandlers();
    await this.wakeUps.keep();
    this.stopBackstop = repeat(() => {
      void this.wakeUps.keep();
      this.readNew();
    }, this.timings.backstopMs);
    this.readNew();
    this.running = Array.from({ length: lines }, () => this.deliverInTurn());
  }

  /**
   * Closes as dropped every not-done mark whose handler is no longer in this worker's list, and
   * finishes each event left with nothing to do, so the sweep can delete it 30 days on (see the
   * ADR on handlers listed by hand). Warns with how many and whose.
   */
  private async dropMarksOfRemovedHandlers(): Promise<void> {
    const names = [...this.byName.keys()];
    try {
      const dropped = await this.database.db.transaction(async (tx) => {
        const marks = await tx
          .update(eventDoneMarks)
          .set({ state: 'dropped', nextTryAt: null, finishedAt: this.clock.now() })
          .where(
            and(
              inArray(eventDoneMarks.state, notDone),
              names.length > 0 ? notInArray(eventDoneMarks.handler, names) : undefined,
            ),
          )
          .returning({ eventId: eventDoneMarks.eventId, handler: eventDoneMarks.handler });
        for (const eventId of new Set(marks.map((mark) => mark.eventId))) {
          await this.finishIfDone(tx, eventId);
        }
        return marks;
      });
      if (dropped.length === 0) return;
      const handlers = [...new Set(dropped.map(({ handler }) => handler))].sort();
      this.logger.warn(
        `Dropped ${String(dropped.length)} open done mark${dropped.length === 1 ? '' : 's'} of handlers no longer in the worker: ${handlers.join(', ')}`,
      );
    } catch (error) {
      this.logger.error(`Could not drop the marks of removed handlers: ${errorText(error)}`);
    }
  }

  /** Lets the try in flight on each line finish, then stops. */
  stop(): Promise<void> {
    this.stopping ??= (async () => {
      this.stopBackstop?.();
      for (const timer of this.retryTimers) clearTimeout(timer);
      await this.wakeUps.close();
      this.wake();
      await Promise.all([...this.running, this.reading]);
    })();
    return this.stopping;
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  private renewWake(): void {
    this.woken = new Promise((resolve) => {
      this.wakeLines = resolve;
    });
  }

  /** Wakes every line that found nothing to deliver. */
  private wake(): void {
    const wakeLines = this.wakeLines;
    this.renewWake();
    wakeLines();
  }

  /** Reads every new event (one read at a time, however often asked), then wakes the lines. */
  private readNew(): void {
    if (this.stopped() || this.readQueued) return;
    this.readQueued = true;
    this.reading = this.reading.then(async () => {
      this.readQueued = false;
      try {
        while ((await this.readSome()) === readBatch);
      } catch (error) {
        this.logger.error(`Could not read new events: ${errorText(error)}`);
      }
      this.wake();
    });
  }

  /**
   * Makes the done marks of the oldest events not read yet, only for handlers that want each, and
   * notes them read; one no handler wants is finished at once. Answers how many it read.
   */
  private readSome(): Promise<number> {
    return this.database.db.transaction(async (tx) => {
      // One reader at a time across workers: two readers committing out of order could let a
      // line see a document's later event before its earlier one.
      await holdEventReading(tx);
      const batch = await tx
        .select({ ...newEventColumns, subjectId: events.subjectId })
        .from(events)
        .where(isNull(events.readAt))
        .orderBy(asc(events.id))
        .limit(readBatch);
      const now = this.clock.now();
      const marks: (typeof eventDoneMarks.$inferInsert)[] = [];
      for (const handler of this.handlers) {
        const wanted = batch.filter(({ name }) =>
          (handler.wants as readonly string[]).includes(name),
        );
        if (wanted.length === 0) continue;
        const hearing = handler.hearing && (await handler.hearing(tx, wanted));
        for (const event of wanted) {
          const heard = hearing ? hearing.get(event.id) : 'on';
          if (heard === undefined) continue;
          marks.push({
            eventId: event.id,
            handler: handler.name,
            subjectId: event.subjectId,
            // A plugin on but held off has its events dropped as they arrive.
            state: heard === 'on' ? 'waiting' : 'dropped',
            finishedAt: heard === 'on' ? null : now,
          });
        }
      }
      for (let at = 0; at < marks.length; at += marksPerInsert) {
        await tx
          .insert(eventDoneMarks)
          .values(marks.slice(at, at + marksPerInsert))
          .onConflictDoNothing();
      }
      const wanted = new Set(
        marks.filter(({ state }) => state === 'waiting').map(({ eventId }) => eventId),
      );
      const ids = (pick: (id: string) => boolean) =>
        batch.map(({ id }) => id).filter((id) => pick(id));
      const listenedTo = ids((id) => wanted.has(id));
      const nobodyListens = ids((id) => !wanted.has(id));
      if (listenedTo.length > 0) {
        await tx.update(events).set({ readAt: now }).where(inArray(events.id, listenedTo));
      }
      if (nobodyListens.length > 0) {
        await tx
          .update(events)
          .set({ readAt: now, finishedAt: now })
          .where(inArray(events.id, nobodyListens));
      }
      return batch.length;
    });
  }

  /** One line of delivery: delivers while there is something to, then waits to be woken. */
  private async deliverInTurn(): Promise<void> {
    while (!this.stopped()) {
      const woken = this.woken;
      let delivered = false;
      try {
        delivered = await this.deliverOne();
      } catch (error) {
        this.logger.error(`Could not deliver an event: ${errorText(error)}`);
      }
      if (!delivered) await woken;
    }
  }

  /**
   * Takes one (document, handler) line no one else holds whose oldest not-done event is due, and
   * tries its handler on it. Answers false when there was none. A failed try that is tried again
   * wakes the lines once it is due, timed from the commit so no line looks before the wait is saved.
   */
  private async deliverOne(): Promise<boolean> {
    const names = [...this.byName.keys()];
    if (names.length === 0 || this.stopped()) return false;
    const outcome = await this.database.db.transaction(async (tx) => {
      const earlier = alias(eventDoneMarks, 'earlier');
      const [mark] = await tx
        .select({
          eventId: eventDoneMarks.eventId,
          handler: eventDoneMarks.handler,
          tries: eventDoneMarks.tries,
        })
        .from(eventDoneMarks)
        .where(
          and(
            inArray(eventDoneMarks.state, notDone),
            inArray(eventDoneMarks.handler, names),
            or(isNull(eventDoneMarks.nextTryAt), lte(eventDoneMarks.nextTryAt, this.clock.now())),
            notExists(
              tx
                .select({ eventId: earlier.eventId })
                .from(earlier)
                .where(
                  and(
                    eq(earlier.subjectId, eventDoneMarks.subjectId),
                    eq(earlier.handler, eventDoneMarks.handler),
                    inArray(earlier.state, notDone),
                    lt(earlier.eventId, eventDoneMarks.eventId),
                  ),
                ),
            ),
          ),
        )
        .orderBy(asc(eventDoneMarks.eventId))
        .limit(1)
        .for('update', { skipLocked: true });
      const handler = mark && this.byName.get(mark.handler);
      if (!mark || !handler) return { delivered: false };
      const [row] = await tx.select().from(events).where(eq(events.id, mark.eventId));
      if (!row) throw new Error(`The event ${mark.eventId} of a done mark is gone`);
      // The try and its lines run under the id of the request that made the change (ADR 0130).
      const retryInMs = await runUnderRequestId(row.requestId, async () => {
        const ending = { eventId: row.id, handler: handler.name, attempt: mark.tries.length + 1 };
        this.logger.debug('Delivery started', ending);
        const took = stopwatch();
        const triedAt = this.clock.now().toISOString();
        const { error, thrown, gaveUp, notHeld } = await this.tryOnce(handler, row);
        const durationMs = took();
        return this.saveTry(
          tx,
          handler,
          mark,
          row,
          { at: triedAt, error },
          { gaveUp, notHeld, thrown, line: { ...ending, durationMs } },
        );
      });
      await this.finishIfDone(tx, row.id);
      return { delivered: true, retryInMs };
    });
    if (outcome.retryInMs !== undefined) this.wakeAfter(outcome.retryInMs);
    return outcome.delivered;
  }
  /**
   * Saves how `mark`'s try on `row` went, and writes its ending line with the `line` fields (ADR
   * 0130): done when it worked (`info`); dropped when the event holds no data of the version
   * `handler` hears, or when it failed and `handler` no longer hears the event (its plugin was
   * turned off while it ran) (`info`); failed when it gave up or after the last try (`error`);
   * otherwise trying again after a wait doubling from the first retry's (`warn`). Gives that wait
   * when there is one. Each ending is counted in the work metrics (ADR 0144): a dropped one as done.
   * A failed last try is reported to the admin's tracker (ADR 0127), naming the handler's plugin
   * for a plugin's; a handler giving up explained why itself, and is not.
   */
  private async saveTry(
    tx: Transaction,
    handler: EventHandler,
    mark: { eventId: string; handler: string; tries: HandlerTry[] },
    row: typeof events.$inferSelect,
    latest: HandlerTry,
    {
      gaveUp,
      notHeld,
      thrown,
      line,
    }: { gaveUp: boolean; notHeld: boolean; thrown: unknown; line: DeliveryLine },
  ): Promise<number | undefined> {
    const tries = [...mark.tries, latest];
    const { error } = latest;
    // The line says what failed cleaned (ADR 0130); the saved error stays as it was, for the panel.
    const said = thrown === undefined ? error : errorText(thrown);
    const now = this.clock.now();
    const where = and(
      eq(eventDoneMarks.eventId, mark.eventId),
      eq(eventDoneMarks.handler, mark.handler),
    );
    const ended = (outcome: WorkOutcome) => {
      this.metrics.workEnded('event-deliveries', outcome, line.durationMs);
      return line;
    };
    if (error === null) {
      await tx
        .update(eventDoneMarks)
        .set({ state: 'done', tries, nextTryAt: null, finishedAt: now })
        .where(where);
      this.logger.log('Delivery done', ended('done'));
      return undefined;
    }
    if (notHeld || (handler.hearing && (await handler.hearing(tx, [row])).get(row.id) !== 'on')) {
      await tx
        .update(eventDoneMarks)
        .set({ state: 'dropped', tries, nextTryAt: null, finishedAt: now, lastError: error })
        .where(where);
      this.logger.log(`Delivery dropped: ${String(said)}`, ended('done'));
      return undefined;
    }
    if (gaveUp) {
      this.logger.error(
        `The handler ${mark.handler} gave up on event ${row.id} (${row.name}): ${String(said)}`,
        ended('gave_up'),
      );
      await tx
        .update(eventDoneMarks)
        .set({
          state: 'failed',
          tries,
          nextTryAt: null,
          finishedAt: now,
          lastError: error,
          gaveUp: true,
        })
        .where(where);
      return undefined;
    }
    if (tries.length >= eventRetries.triesInAll) {
      this.logger.error(
        `The handler ${mark.handler} gave up on event ${row.id} (${row.name}) after ${String(eventRetries.triesInAll)} tries: ${String(said)}`,
        ended('gave_up'),
      );
      // A plugin's reason is its own free text, so only that its handler failed is reported.
      this.reports.report(handler.plugin ? pluginFailure('handler') : thrown, {
        job: { queue: 'event-deliveries', jobId: `${row.id}:${mark.handler}` },
        ...(handler.plugin && { plugin: handler.plugin }),
      });
      await tx
        .update(eventDoneMarks)
        .set({ state: 'failed', tries, nextTryAt: null, finishedAt: now, lastError: error })
        .where(where);
      return undefined;
    }
    this.logger.warn(
      `The handler ${mark.handler} failed on event ${row.id} (${row.name}). Try ${String(tries.length)} of ${String(eventRetries.triesInAll)} failed: ${String(said)}`,
      ended('retrying'),
    );
    const wait = retryWaitMs(this.timings.firstRetryMs, tries.length);
    await tx
      .update(eventDoneMarks)
      .set({
        state: 'trying_again',
        tries,
        nextTryAt: new Date(now.getTime() + wait),
        lastError: error,
      })
      .where(where);
    return wait;
  }

  /**
   * Hands `row`'s event to `handler` once, in the version it hears: answers the error (`null` when
   * it finished in time) as text and as thrown, and whether the handler gave up. A handler keeping its own time limit is
   * held to that one instead. An event holding no data of that version (saved before that version
   * was sent) is not handed over: it is `notHeld`, with the error saying so.
   */
  private async tryOnce(
    handler: EventHandler,
    row: typeof events.$inferSelect,
  ): Promise<{ error: string | null; thrown?: unknown; gaveUp: boolean; notHeld: boolean }> {
    let timer: NodeJS.Timeout | undefined;
    const limit = this.timings.tryLimitMs;
    try {
      const version = handler.versionOf?.(row.name);
      const event = checkedEvent(row, version, this.sentEvents.catalogue);
      if (!event) {
        return {
          error: `The event holds no version ${String(version)} of ${row.name}: it was saved before that version was sent`,
          gaveUp: false,
          notHeld: true,
        };
      }
      const handled = handler.handle(event, {});
      await (handler.limitsItsTries
        ? handled
        : Promise.race([
            handled,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                reject(new Error(`It took longer than ${String(limit / 1000)} seconds`));
              }, limit);
            }),
          ]));
      return { error: null, gaveUp: false, notHeld: false };
    } catch (error) {
      return {
        error: describeError(error),
        thrown: error,
        gaveUp: error instanceof HandlerGaveUp,
        notHeld: false,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Finishes event `eventId` once every done mark is done or failed; its keep starts then. */
  private async finishIfDone(tx: Transaction, eventId: string): Promise<void> {
    // Taking the event's row makes another worker finishing a mark of the same event wait, so the
    // last of them always sees every other mark.
    await tx.select({ id: events.id }).from(events).where(eq(events.id, eventId)).for('update');
    const [open] = await tx
      .select({ handler: eventDoneMarks.handler })
      .from(eventDoneMarks)
      .where(and(eq(eventDoneMarks.eventId, eventId), inArray(eventDoneMarks.state, notDone)))
      .limit(1);
    if (open) return;
    await tx.update(events).set({ finishedAt: this.clock.now() }).where(eq(events.id, eventId));
  }

  /** Wakes the lines after `ms`, when a try waiting for it is due. */
  private wakeAfter(ms: number): void {
    const timer = setTimeout(() => {
      this.retryTimers.delete(timer);
      this.wake();
    }, ms).unref();
    this.retryTimers.add(timer);
  }
}
