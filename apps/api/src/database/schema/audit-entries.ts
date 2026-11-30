import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { doerKinds, subjectKinds } from '../../audit/activities.js';
import { id, organizationId, time } from './columns.js';

// The audit log (see the ADRs on audit entries): one row per audit entry, never changed or removed.
// Triggers written by hand in the migration refuse UPDATE, DELETE and TRUNCATE; only a DELETE in a
// transaction that turned on `paperstack.audit_cleanup` gets through. Names are kept as they were,
// and the ids of the doer and the subject are plain text, not links, so entries outlive what they
// describe. The organization link has no cascade: it never removes entries on its own.

const quoted = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

export const auditEntries = pgTable(
  'audit_entries',
  {
    id: id(),
    organizationId: organizationId(),
    happenedAt: time('happened_at'),
    activity: text('activity').notNull(),
    doerKind: text('doer_kind', { enum: doerKinds }).notNull(),
    /** The person's user id; empty for a plugin, System and someone not signed in. */
    doerUserId: text('doer_user_id'),
    /** The person's name, or a plugin's display name, then. */
    doerName: text('doer_name'),
    doerEmail: text('doer_email'),
    /** A plugin's fixed name and its version then (ADR 0076); both empty for any other doer. */
    doerPluginName: text('doer_plugin_name'),
    doerPluginVersion: text('doer_plugin_version'),
    subjectKind: text('subject_kind', { enum: subjectKinds }).notNull(),
    subjectId: text('subject_id').notNull(),
    subjectName: text('subject_name').notNull(),
    /** Names, ids and before → after values only: never secrets or long text. */
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    /** The entry that started this one in bulk work, if any. */
    causedBy: uuid('caused_by'),
    /** How many entries this one started; 0 for an entry that started nothing. */
    startedCount: integer('started_count').notNull().default(0),
    ip: text('ip'),
    /** The raw user agent of the request; the list reads browser and system names from it. */
    userAgent: text('user_agent'),
    /**
     * The access token the work was done through, by plain id (it outlives the token), with its
     * name then and its hint; all empty for browser and System work. Never the token or its hash.
     */
    accessTokenId: text('access_token_id'),
    accessTokenName: text('access_token_name'),
    accessTokenHint: text('access_token_hint'),
    /**
     * Whether the work was done on the server's command line (ADR 0089), by whichever doer it
     * names; such work has no IP and no user agent. False for everything else.
     */
    fromCommandLine: boolean('from_command_line').notNull().default(false),
    /**
     * The fixed name of the plugin whose screen a person's work came through (ADR 0091); the doer
     * stays the person. Empty for everything else, and never set on a plugin's own work.
     */
    throughPlugin: text('through_plugin'),
  },
  (table) => [
    check('audit_entries_doer_kind_known', sql`${table.doerKind} in (${quoted(doerKinds)})`),
    check(
      'audit_entries_subject_kind_known',
      sql`${table.subjectKind} in (${quoted(subjectKinds)})`,
    ),
    // A plugin is named by its fixed name and version, and nothing else names one.
    check(
      'audit_entries_plugin_doer_whole',
      sql`(${table.doerKind} = 'plugin') = (${table.doerPluginName} is not null) and (${table.doerPluginName} is null) = (${table.doerPluginVersion} is null)`,
    ),
    check('audit_entries_started_count', sql`${table.startedCount} >= 0`),
    // A token is named whole or not at all.
    check(
      'audit_entries_access_token_whole',
      sql`(${table.accessTokenId} is null) = (${table.accessTokenName} is null) and (${table.accessTokenId} is null) = (${table.accessTokenHint} is null)`,
    ),
    // Work on the server's command line came from no browser.
    check(
      'audit_entries_command_line_no_browser',
      sql`not ${table.fromCommandLine} or (${table.ip} is null and ${table.userAgent} is null)`,
    ),
    // Work through a plugin's screen is a person's, never a plugin's own.
    check(
      'audit_entries_through_plugin_by_person',
      sql`${table.throughPlugin} is null or ${table.doerKind} = 'person'`,
    ),
    // The log's one order, newest first. No index on the time alone: every read is one organization's.
    index('audit_entries_organization_happened').on(
      table.organizationId,
      table.happenedAt.desc(),
      table.id.desc(),
    ),
    // Everything one person did.
    index('audit_entries_organization_doer').on(
      table.organizationId,
      table.doerUserId,
      table.happenedAt.desc(),
      table.id.desc(),
    ),
    // Everything that happened to one thing, found by its id even after it was deleted for good.
    index('audit_entries_organization_subject').on(
      table.organizationId,
      table.subjectId,
      table.happenedAt.desc(),
      table.id.desc(),
    ),
    // Everything done through one access token (`?accessToken=`); most entries came from a browser.
    index('audit_entries_organization_access_token')
      .on(table.organizationId, table.accessTokenId, table.happenedAt.desc(), table.id.desc())
      .where(sql`${table.accessTokenId} is not null`),
    // The entries one bulk action started (`?causedBy=`); most entries started nothing.
    index('audit_entries_organization_caused_by')
      .on(table.organizationId, table.causedBy, table.happenedAt.desc(), table.id.desc())
      .where(sql`${table.causedBy} is not null`),
  ],
);
