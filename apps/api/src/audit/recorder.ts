import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import { Clock } from '../clock/clock.js';
import type { Transaction } from '../database/database.js';
import { auditEntries, events } from '../database/schema/index.js';
import {
  type ActivityEventData,
  eventOfActivity,
  type SilentActivity,
} from '../events/activity-events.js';
import type { EventCatalogue } from '../events/event-catalogue.js';
import { eventCatalogue, eventDataLimitBytes } from '../events/event-shapes.js';
import { eventSubjectOf } from '../events/event-subject.js';
import type { EventSubjectKind } from '../events/event-subject-kinds.js';
import { EVENTS_CHANNEL } from '../events/events-channel.js';
import { pluginsMaySee } from '../events/plugins-may-see.js';
import { currentRequestContext } from '../logging/request-context.js';
import type { CallingToken, RequestOrigin, SignedInContext } from '../sessions/signed-in.js';
import type { Activity, SubjectKind } from './activities.js';

/**
 * Who an entry says did it: a user (named as they are right now), a plugin (by its fixed name, with
 * its display name and version now), System, or someone not signed in.
 */
type Doer =
  | { kind: 'person'; userId: string; name: string; email: string }
  | { kind: 'plugin'; name: string; displayName: string; version: string }
  | { kind: 'system' }
  | { kind: 'not_signed_in' };

/**
 * Who recorded entries are by, in which organization's log, and from where. A signed-in caller
 * gives all of it; others (System, someone not signed in) spell it out.
 */
export interface AuditBy {
  organizationId: string;
  doer: Doer;
  origin: RequestOrigin;
  /** The access token the work was done through; none (left out) for browser and System work. */
  accessToken?: CallingToken | null;
  /**
   * The fixed name of the plugin whose screen a person's work came through (ADR 0091); left out
   * for everything else.
   */
  throughPlugin?: string;
  /**
   * Whether the work was done on the server's command line (ADR 0089), whoever the doer is; left
   * out for everything else. Such work has no IP and no user agent.
   */
  fromCommandLine?: boolean;
}

/**
 * Where work that no browser sent comes from: no IP and no user agent (System's, a plugin's, or
 * the server's command line).
 */
export const noOrigin: RequestOrigin = { ip: null, userAgent: null };

/** Entries in `organizationId`'s log by System, which has no request to come from. */
export const bySystem = (organizationId: string): AuditBy => ({
  organizationId,
  doer: { kind: 'system' },
  origin: noOrigin,
});

/** `by`, done on the server's command line: marked so, with no IP and no user agent. */
export const onCommandLine = (by: AuditBy): AuditBy => ({
  ...by,
  origin: noOrigin,
  fromCommandLine: true,
});

/**
 * An entry that sends no event: only an activity the activity → event list sends none for, so an
 * entry leaving out the event its activity sends doesn't build.
 */
interface PlainEntry {
  activity: SilentActivity;
  /** The one main thing it happened to, with the name it has at this moment. */
  subject: { kind: SubjectKind; id: string; name: string };
  /** Names, ids and before → after values only; never secrets, passwords, tokens or long text. */
  details?: Record<string, unknown>;
  event?: undefined;
  eventSubject?: undefined;
}

/**
 * An entry that sends an event: its `event` is the event's data, checked against the latest shape
 * of the event its activity names in the activity → event list. An activity that sends none
 * takes none.
 */
type EntryWithEvent = {
  [A in Activity]: Omit<PlainEntry, 'activity' | 'event' | 'eventSubject'> & {
    activity: A;
    event: ActivityEventData<A>;
    /**
     * What the event happened to, when that isn't the entry's subject (or, for a person, their
     * membership): say, the membership an accepted invite made.
     */
    eventSubject?: { kind: EventSubjectKind; id: string };
  };
}[Activity];

/** One entry an entry can start in bulk work: the same as any entry, but it starts none itself. */
type StartedEntry = PlainEntry | EntryWithEvent;

/** One entry to record, with the entries it started when it's bulk work (written in the same call). */
export type NewAuditEntry = StartedEntry & { started?: readonly StartedEntry[] };

/** Most rows in one insert, keeping its parameters well below Postgres's limit of 65,535. */
const rowsPerInsert = 1000;

type EventRow = typeof events.$inferInsert;

/**
 * What an entry's event says before it is saved: its name, version and checked data, and the kind
 * of thing its shape says it is about.
 */
type CheckedEvent = Pick<EventRow, 'name' | 'version' | 'data' | 'olderVersions'> & {
  about: EventSubjectKind;
};

/** `data` checked against `shape` and the size limit of event `name`'s data; throws when it breaks either. */
function checkedData(name: string, shape: z.ZodType, data: unknown): Record<string, unknown> {
  const checked = shape.parse(data) as Record<string, unknown>;
  const bytes = Buffer.byteLength(JSON.stringify(checked));
  if (bytes > eventDataLimitBytes) {
    throw new Error(`The ${name} event's data takes ${String(bytes)} bytes, over the 16 KB limit`);
  }
  return checked;
}

/**
 * Who `by` says recorded entries are by. A plugin token's call is the plugin's (ADR 0076), with no
 * user, IP, browser, system or token. A person's call through a plugin screen names that plugin
 * beside the person (ADR 0091). A call from the command line is marked so (ADR 0089).
 */
function byOf(by: AuditBy | SignedInContext): AuditBy {
  if (!('session' in by)) return by;
  const { organizationId } = by.membership;
  // A plugin's call comes from PaperStack's own worker: no IP, browser or system.
  if (by.plugin)
    return { organizationId, doer: { kind: 'plugin', ...by.plugin }, origin: noOrigin };
  const person: AuditBy = {
    organizationId,
    doer: { kind: 'person', userId: by.user.id, name: by.user.name, email: by.user.email },
    origin: by.origin,
    accessToken: by.accessToken,
    ...(by.throughPlugin && { throughPlugin: by.throughPlugin.name }),
  };
  return by.fromCommandLine ? onCommandLine(person) : person;
}

/**
 * The one way audit entries are written (see the ADR on audit entries being written by the
 * services): inside the transaction making the change, so both are saved or neither. It needs no
 * Nest, so a command run outside the api can use it as `new AuditRecorder(clock)`.
 */
@Injectable()
export class AuditRecorder {
  /** The events there are, from their shapes; a test recorder may add its own. */
  protected readonly catalogue: EventCatalogue = eventCatalogue;

  /** The event each activity's entry sends; a test recorder may name another. */
  protected readonly eventNames: Readonly<Record<Activity, string | null>> = eventOfActivity;

  constructor(private readonly clock: Clock) {}

  /**
   * Saves `entries` in `tx`, all by `by` at one moment (now). An entry's `started` entries are saved
   * pointing at it (`causedBy`), and it keeps how many there were (`startedCount`). Each entry
   * that passes `event` data sends its event, saved in the same call with the entry's moment, doer
   * and subject (or its `eventSubject`, which must be the kind the event's shape names) and
   * pointing at it, stamped with whether plugins may hear it, judged now. If saving fails, or event
   * data breaks its shape or the 16 KB
   * limit, it throws, and the caller's transaction, change and all, rolls back.
   */
  async record(
    tx: Transaction,
    by: AuditBy | SignedInContext,
    entries: NewAuditEntry | readonly NewAuditEntry[],
  ): Promise<void> {
    const {
      organizationId,
      doer,
      origin,
      accessToken,
      throughPlugin = null,
      fromCommandLine = false,
    } = byOf(by);
    const all: readonly NewAuditEntry[] = 'activity' in entries ? [entries] : entries;
    // Every event is checked before anything is written.
    const sends = new Map(
      [...all, ...all.flatMap((entry) => entry.started ?? [])].map((entry) => [
        entry,
        this.eventOf(entry),
      ]),
    );
    const happenedAt = this.clock.now();
    const shared = {
      organizationId,
      happenedAt,
      doerKind: doer.kind,
      ...(doer.kind === 'person' && {
        doerUserId: doer.userId,
        doerName: doer.name,
        doerEmail: doer.email,
      }),
      ...(doer.kind === 'plugin' && {
        doerName: doer.displayName,
        doerPluginName: doer.name,
        doerPluginVersion: doer.version,
      }),
      ip: origin.ip,
      userAgent: origin.userAgent,
      ...(accessToken && {
        accessTokenId: accessToken.id,
        accessTokenName: accessToken.name,
        accessTokenHint: accessToken.hint,
      }),
      throughPlugin,
      fromCommandLine,
    };
    const toSave: EventRow[] = [];
    // Its deliveries log under the request that made the change (ADR 0130); none outside one.
    const requestId = currentRequestContext()?.requestId ?? null;
    /** Saves `list` as entries, with `more` on each, and keeps the events they send for after. */
    const insert = async (
      list: readonly StartedEntry[],
      more: Partial<typeof auditEntries.$inferInsert> = {},
    ): Promise<string | undefined> => {
      let first: string | undefined;
      for (let at = 0; at < list.length; at += rowsPerInsert) {
        const chunk = list.slice(at, at + rowsPerInsert);
        // RETURNING answers the rows in the order of VALUES, so each id is its entry's.
        const ids = await tx
          .insert(auditEntries)
          .values(
            chunk.map((entry) => ({
              ...shared,
              activity: entry.activity,
              subjectKind: entry.subject.kind,
              subjectId: entry.subject.id,
              subjectName: entry.subject.name,
              details: entry.details ?? {},
              ...more,
            })),
          )
          .returning({ id: auditEntries.id });
        first ??= ids[0]?.id;
        for (const [index, entry] of chunk.entries()) {
          const checked = sends.get(entry);
          if (!checked) continue;
          const { about, ...event } = checked;
          const subject =
            entry.eventSubject ?? (await eventSubjectOf(tx, organizationId, entry.subject));
          if (subject.kind !== about) {
            throw new Error(`The ${event.name} event is about a ${about}, not a ${subject.kind}`);
          }
          toSave.push({
            ...event,
            subjectKind: subject.kind,
            subjectId: subject.id,
            happenedAt,
            organizationId,
            doerKind: doer.kind,
            doerUserId: doer.kind === 'person' ? doer.userId : null,
            doerPluginName: doer.kind === 'plugin' ? doer.name : null,
            auditEntryId: ids[index]?.id,
            requestId,
          });
        }
      }
      return first;
    };
    await insert(all.filter((entry) => !entry.started?.length));
    for (const starter of all.filter((entry) => entry.started?.length)) {
      const started = starter.started ?? [];
      const written = await insert([starter], { startedCount: started.length });
      await insert(started, { causedBy: written });
    }
    const maySee = await pluginsMaySee(tx, organizationId, toSave);
    await this.saveEvents(
      tx,
      toSave.map((row, index) => ({ ...row, pluginsMaySee: maySee[index] ?? false })),
    );
  }

  /**
   * The event `entry` sends, its data checked against the latest shape of the event its activity
   * names and the size limit, with the data of each older version still sent (ADR 0156), built from
   * that checked data by the version's own build and checked the same way. Throws when any data
   * breaks its shape or the limit, when the activity sends no event, or when the event it names
   * has no shape.
   */
  private eventOf(entry: StartedEntry): CheckedEvent | undefined {
    if (entry.event === undefined) return undefined;
    // Widened to every activity: a caller may get round the types, and must hear about it.
    const name = this.eventNames[entry.activity as Activity];
    if (name === null)
      throw new Error(`${entry.activity} sends no event, yet event data was passed`);
    const latest = this.catalogue.latest(name);
    if (!latest) throw new Error(`The event ${name} has no shape, so it can't be sent`);
    const data = checkedData(name, latest.shape.data, entry.event);
    const olderVersions = Object.fromEntries(
      this.catalogue
        .versionsSentOf(name)
        .filter((version) => version !== latest.version)
        .map((version) => {
          const shape = this.catalogue.at(name, version);
          const build = shape?.build as ((newest: unknown) => unknown) | undefined;
          if (!shape || !build) {
            throw new Error(
              `Version ${String(version)} of ${name} is still sent, yet has no build`,
            );
          }
          return [String(version), checkedData(name, shape.data, build(data))];
        }),
    );
    return { name, version: latest.version, data, olderVersions, about: latest.shape.subject };
  }

  /**
   * Saves `rows`, the events of the entries just written, in `tx`, and sends a `NOTIFY` on
   * {@link EVENTS_CHANNEL} that Postgres delivers only once `tx` commits.
   */
  protected async saveEvents(tx: Transaction, rows: readonly EventRow[]): Promise<void> {
    if (rows.length === 0) return;
    for (let at = 0; at < rows.length; at += rowsPerInsert) {
      await tx.insert(events).values(rows.slice(at, at + rowsPerInsert));
    }
    await tx.execute(sql`select pg_notify(${EVENTS_CHANNEL}, '')`);
  }
}
