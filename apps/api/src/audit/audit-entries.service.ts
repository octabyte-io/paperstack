import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, isNull, lt, notExists, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { createdOrder, positionOf, toPage } from '../api-pattern/list-page.js';
import { ProblemException } from '../api-pattern/problem.js';
import { Database } from '../database/database.js';
import { dayStartIn, nextDay } from '../clock/days.js';
import { auditEntries } from '../database/schema/index.js';
import { userAgentNames } from '../sessions/session-list.js';
import { personBehind, type SignedInContext } from '../sessions/signed-in.js';
import type { Activity } from './activities.js';
import {
  type AuditEntry,
  type AuditEntryListQuery,
  type AuditEntryPage,
  type AuditEntryWithEvent,
  pluginOfDoer,
} from './audit-entries.schemas.js';
import { eventOfEntry } from '../events/entry-event.js';
import { PluginCatalogue } from '../plugins/plugin-catalogue.js';
import { SightService } from '../sight/sight.service.js';
import { inPluginSight } from './plugin-sight-entries.js';

/** One answer for an entry id that is malformed, unknown or another organization's. */
const auditEntryNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'audit_entry_not_found',
    'This audit entry does not exist or you cannot see it.',
  );

const AuditEntryId = z.uuid();

/** The log's one order, newest first: by when it happened, then by id. */
const byHappened = { createdAt: auditEntries.happenedAt, id: auditEntries.id };

type AuditEntryRow = typeof auditEntries.$inferSelect;

const toAuditEntry = (row: AuditEntryRow): AuditEntry => ({
  id: row.id,
  happenedAt: row.happenedAt.toISOString(),
  // Only the recorder writes entries, and it takes only known activities.
  activity: row.activity as Activity,
  doer: {
    kind: row.doerKind,
    userId: row.doerUserId,
    name: row.doerName,
    email: row.doerEmail,
    pluginName: row.doerPluginName,
    pluginVersion: row.doerPluginVersion,
  },
  subject: { kind: row.subjectKind, id: row.subjectId, name: row.subjectName },
  details: row.details,
  causedBy: row.causedBy,
  startedCount: row.startedCount,
  ip: row.ip,
  userAgent: row.userAgent,
  ...userAgentNames(row.userAgent),
  accessToken:
    row.accessTokenId === null
      ? null
      : { id: row.accessTokenId, name: row.accessTokenName ?? '', hint: row.accessTokenHint ?? '' },
  throughPlugin: row.throughPlugin,
  fromCommandLine: row.fromCommandLine,
});

/** The audit entries table again, as the entry that started a listed one. */
const starter = alias(auditEntries, 'starter');

/** The audit entries table, or its {@link starter} alias. */
type EntriesTable = typeof auditEntries | typeof starter;

/**
 * The entries `doer` did: `me` is the user asking (`myUserId`; none for a plugin, so `me` matches
 * nothing), `plugin:<name>` a plugin.
 */
function doneBy(table: EntriesTable, doer: string, myUserId: string | null): SQL | undefined {
  if (doer === 'system' || doer === 'not_signed_in') return eq(table.doerKind, doer);
  const plugin = pluginOfDoer(doer);
  if (plugin !== undefined) {
    return and(eq(table.doerKind, 'plugin'), eq(table.doerPluginName, plugin));
  }
  const userId = doer === 'me' ? myUserId : doer;
  if (userId === null) return sql`false`;
  return and(eq(table.doerKind, 'person'), eq(table.doerUserId, userId));
}

/**
 * Who reads the log: the caller, and for a plugin (or a person through its screen, ADR 0091) the
 * folders hidden from it (ADR 0061), whose
 * entries it never sees; `undefined` for anyone else, who sees every entry.
 */
interface Reader {
  signedIn: SignedInContext;
  hiddenFromPlugin: readonly string[] | undefined;
}

/** Where an entry of `table` is in `reader`'s organization and in their sight. */
function seenBy(db: Database['db'], table: EntriesTable, reader: Reader): SQL | undefined {
  const { signedIn, hiddenFromPlugin } = reader;
  return and(
    eq(table.organizationId, signedIn.membership.organizationId),
    hiddenFromPlugin === undefined ? undefined : inPluginSight(db, table, hiddenFromPlugin),
  );
}

/**
 * Where an entry of `table` is seen by `reader` and meets every filter of `query` (not
 * `causedBy`, which picks the started entries).
 */
function matching(
  db: Database['db'],
  table: EntriesTable,
  reader: Reader,
  { doer, activity, from, to, tz, subject, accessToken }: AuditEntryListQuery,
): SQL | undefined {
  const { signedIn } = reader;
  return and(
    seenBy(db, table, reader),
    doer === undefined ? undefined : doneBy(table, doer, personBehind(signedIn)),
    activity === undefined ? undefined : inArray(table.activity, activity),
    // Both days kept: from the start of `from` up to the start of the day after `to`, in `tz`.
    from === undefined ? undefined : gte(table.happenedAt, new Date(dayStartIn(from, tz))),
    to === undefined ? undefined : lt(table.happenedAt, new Date(dayStartIn(nextDay(to), tz))),
    subject === undefined ? undefined : eq(table.subjectId, subject),
    accessToken === undefined ? undefined : eq(table.accessTokenId, accessToken),
  );
}

/**
 * Which entries the list shows besides meeting the filters (see the ADR on the audit log): with
 * `causedBy`, the entries it started; otherwise entries started by nothing, and started entries
 * whose starter the same filters leave out (one lookup by id). A started entry whose starter is
 * listed sits folded under it.
 */
function unfolded(db: Database['db'], reader: Reader, query: AuditEntryListQuery): SQL | undefined {
  if (query.causedBy !== undefined) return eq(auditEntries.causedBy, query.causedBy);
  return or(
    isNull(auditEntries.causedBy),
    notExists(
      db
        .select({ id: starter.id })
        .from(starter)
        .where(and(eq(starter.id, auditEntries.causedBy), matching(db, starter, reader, query))),
    ),
  );
}

/** Reading the audit log; entries are written only by the recorder. */
@Injectable()
export class AuditEntriesService {
  constructor(
    private readonly database: Database,
    private readonly plugins: PluginCatalogue,
    private readonly sight: SightService,
  ) {}

  /**
   * `signedIn` as a reader of the log: a plugin, or a person through a plugin's screen, with the
   * folders hidden from it.
   */
  private async readerOf(signedIn: SignedInContext): Promise<Reader> {
    return {
      signedIn,
      hiddenFromPlugin:
        signedIn.plugin || signedIn.throughPlugin
          ? (await this.sight.of(signedIn)).hiddenFolderIds
          : undefined,
    };
  }

  /**
   * One page of the caller's organization's audit log, newest first (`happenedAt`, then `id`),
   * narrowed by the query's filters. Reads one row more than asked to learn whether a next page
   * exists.
   */
  async list(signedIn: SignedInContext, query: AuditEntryListQuery): Promise<AuditEntryPage> {
    const { after, order } = createdOrder(byHappened, 'desc', query.cursor);
    const reader = await this.readerOf(signedIn);
    const { db } = this.database;
    const rows = await this.database.db
      .select({
        entry: auditEntries,
        id: auditEntries.id,
        position: positionOf(byHappened.createdAt),
      })
      .from(auditEntries)
      .where(and(matching(db, auditEntries, reader, query), unfolded(db, reader, query), after))
      .orderBy(...order)
      .limit(query.limit + 1);
    return toPage(rows, query.limit, ({ entry }) => toAuditEntry(entry));
  }

  /**
   * One of the organization's entries with the event it sent; a malformed, unknown or another
   * organization's id is `404`, and so is, for a plugin, an entry about something hidden from it.
   */
  async get(signedIn: SignedInContext, id: string): Promise<AuditEntryWithEvent> {
    if (!AuditEntryId.safeParse(id).success) throw auditEntryNotFound();
    const { organizationId } = signedIn.membership;
    const reader = await this.readerOf(signedIn);
    const [row] = await this.database.db
      .select()
      .from(auditEntries)
      .where(and(eq(auditEntries.id, id), seenBy(this.database.db, auditEntries, reader)));
    if (!row) throw auditEntryNotFound();
    const entry = toAuditEntry(row);
    return {
      ...entry,
      event: await eventOfEntry(
        this.database.db,
        organizationId,
        id,
        entry.activity,
        (name) => this.plugins.find(name)?.manifest.displayName,
      ),
    };
  }
}
