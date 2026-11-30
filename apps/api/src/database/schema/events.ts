import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { doerKinds } from '../../audit/activities.js';
import { eventSubjectKinds } from '../../events/event-subject-kinds.js';
import { id, organizationId } from './columns.js';

// Events and their done marks (see the ADRs on events): each event is saved by the audit recorder
// in the change's own transaction and waits here for the worker to deliver it to every handler.
// The audit entry and the subject are plain ids, never links, so deleting either never touches
// the event and deleting the event never touches them. A trigger written by hand in the migration
// refuses any change to what an event says; only the delivery bookkeeping (`read_at`,
// `finished_at`) is ever updated.

const quoted = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

export const events = pgTable(
  'events',
  {
    id: id(),
    /** Such as `document.updated`. */
    name: text('name').notNull(),
    /** The data shape's version, a whole number per name starting at 1. */
    version: integer('version').notNull(),
    /** The same moment as the audit entry that sent it. */
    happenedAt: timestamp('happened_at', { withTimezone: true }).notNull(),
    organizationId: organizationId(),
    doerKind: text('doer_kind', { enum: doerKinds }).notNull(),
    /** The person's user id; empty for a plugin, System and someone not signed in. */
    doerUserId: text('doer_user_id'),
    /** The plugin's fixed name when a plugin did it (ADR 0076); empty for any other doer. */
    doerPluginName: text('doer_plugin_name'),
    /** Its own list, apart from the audit log's: people events name the membership. */
    subjectKind: text('subject_kind', { enum: eventSubjectKinds }).notNull(),
    subjectId: text('subject_id').notNull(),
    /** The audit entry that sent it; empty for an event no entry sent. */
    auditEntryId: uuid('audit_entry_id'),
    /**
     * Whether plugins may hear it (ADR 0061), judged once right after the change and shared by
     * every plugin: no when it is about a folder or document hidden from plugins (a limited one, or
     * one in a limited folder) then; yes for every other event. Events saved before plugins could
     * hear any were all read already, so the yes they were given never reached a plugin.
     */
    pluginsMaySee: boolean('plugins_may_see').notNull().default(true),
    /** Ids and short values only, at most 16 KB, checked against the name's shape before saving. */
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    /**
     * The data of each older version of its name still sent when it was saved (ADR 0156), by
     * version, each built from the same change by that version's own build: one event, one id, in
     * every version a listener may choose. `version` and `data` are the newest; none before a
     * name had two versions sent.
     */
    olderVersions: jsonb('older_versions')
      .$type<Record<string, Record<string, unknown>>>()
      .notNull()
      .default({}),
    /**
     * The id of the request that made the change (ADR 0130), so its deliveries log under it; empty
     * for a change no request made. Never part of what a handler or plugin is given (ADR 0056).
     */
    requestId: text('request_id'),
    /** When the worker first read it and made its done marks; empty until then. */
    readAt: timestamp('read_at', { withTimezone: true }),
    /** When every handler had it done or failed; its 30-day keep starts then. */
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    check('events_version', sql`${table.version} >= 1`),
    check('events_doer_kind_known', sql`${table.doerKind} in (${quoted(doerKinds)})`),
    check(
      'events_plugin_doer_whole',
      sql`(${table.doerKind} = 'plugin') = (${table.doerPluginName} is not null)`,
    ),
    check('events_subject_kind_known', sql`${table.subjectKind} in (${quoted(eventSubjectKinds)})`),
    // The worker's "not read yet, by id".
    index('events_unread')
      .on(table.id)
      .where(sql`${table.readAt} is null`),
    // The sweep's finished events, oldest first.
    index('events_finished')
      .on(table.finishedAt)
      .where(sql`${table.finishedAt} is not null`),
    // The event an audit entry sent.
    index('events_audit_entry').on(table.auditEntryId),
  ],
);

/**
 * A done mark's states: waiting for its first try, trying again after a failed one, done, failed,
 * and dropped: closed at the worker's start because its handler is no longer in the worker, or
 * because its plugin was turned off, uninstalled or held off.
 */
export const doneMarkStates = ['waiting', 'trying_again', 'done', 'failed', 'dropped'] as const;

/** One try of a handler on an event: when, and its error (`null` when it worked). */
export interface HandlerTry {
  at: string;
  error: string | null;
}

export const eventDoneMarks = pgTable(
  'event_done_marks',
  {
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    /** The handler's fixed name, such as `thumbnail`. */
    handler: text('handler').notNull(),
    /** The event's subject id (its document's), so each handler keeps one line per document. */
    subjectId: text('subject_id').notNull(),
    state: text('state', { enum: doneMarkStates }).notNull().default('waiting'),
    /** When the next try is due; empty once done or failed. */
    nextTryAt: timestamp('next_try_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    lastError: text('last_error'),
    /** Whether the handler gave up (a plugin's `GiveUp`), failing the event at once; `lastError` says why. */
    gaveUp: boolean('gave_up').notNull().default(false),
    /** Each try's time and error, oldest first: at most 5. */
    tries: jsonb('tries').$type<HandlerTry[]>().notNull().default([]),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.handler] }),
    check('event_done_marks_state_known', sql`${table.state} in (${quoted(doneMarkStates)})`),
    check('event_done_marks_tries', sql`jsonb_array_length(${table.tries}) <= 5`),
    // Each line's oldest event not done yet: per document and handler, by id.
    index('event_done_marks_open')
      .on(table.subjectId, table.handler, table.eventId)
      .where(sql`${table.state} in ('waiting', 'trying_again')`),
  ],
);
