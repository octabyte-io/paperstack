import { sql } from 'drizzle-orm';
import { bigint, check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { id, organizationId, time } from './columns.js';
import { folders } from './documents.js';
import { memberships, users } from './organizations.js';

// Exports (ADR 0142): each row is the only true record of one export, from the moment a person
// starts it until it is cleaned up. The `exports` queue only carries the row's id.

const quoted = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * Where an export stands: `waiting` and `running` are live; `ready` can be downloaded; `failed`,
 * `cancelled` and `expired` are over.
 */
export const exportStates = [
  'waiting',
  'running',
  'ready',
  'failed',
  'cancelled',
  'expired',
] as const;

export type ExportState = (typeof exportStates)[number];

/** Where an export was started: the web (or a script with an access token), or the server's command line. */
export const exportOrigins = ['web', 'command_line'] as const;

/** What an export covers: the whole organization, one folder with all inside it, or chosen documents. */
export const exportScopes = ['organization', 'folder', 'selection'] as const;

/** Which versions go in: every version, or only each document's current one. */
export const exportVersionChoices = ['all', 'current'] as const;

export const documentExports = pgTable(
  'exports',
  {
    id: id(),
    organizationId: organizationId(),
    /** The membership of the person who started it: the only one who may read or download it. */
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => memberships.id, { onDelete: 'cascade' }),
    /** The user who started it, named in its audit entries. */
    startedBy: uuid('started_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    origin: text('origin', { enum: exportOrigins }).notNull(),
    scope: text('scope', { enum: exportScopes }).notNull(),
    /** The folder a folder export starts with; emptied if the folder is deleted later. */
    folderId: uuid('folder_id').references(() => folders.id, { onDelete: 'set null' }),
    /** The chosen documents of a selection export. */
    documentIds: uuid('document_ids').array(),
    /** What is exported, named as it was at the start: the folder's name, say. */
    scopeName: text('scope_name').notNull(),
    versions: text('versions', { enum: exportVersionChoices }).notNull(),
    state: text('state', { enum: exportStates }).notNull().default('waiting'),
    /** The documents that go in, and those left out because the person may only view them. */
    documentCount: integer('document_count').notNull().default(0),
    leftOutCount: integer('left_out_count').notNull().default(0),
    /** Progress while it runs: documents written so far and bytes of the ZIP written so far. */
    documentsDone: integer('documents_done').notNull().default(0),
    bytesWritten: bigint('bytes_written', { mode: 'number' }).notNull().default(0),
    /** The ZIP's name, worked out at the frozen moment, such as `PaperStack export - Clients - 2026-11-04.zip`. */
    fileName: text('file_name'),
    /** Where the finished ZIP is kept: `exports/<organizationId>/<exportId>`. */
    storageKey: text('storage_key'),
    /** The finished ZIP's size. */
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    /** Why a failed export failed, in a few words a person can read. */
    problem: text('problem'),
    /** The frozen moment it was built from ("as of"). */
    asOf: timestamp('as_of', { withTimezone: true }),
    /** How many times the worker started building it. */
    tries: integer('tries').notNull().default(0),
    /** When the person started it. */
    createdAt: time('created_at'),
    /** When the worker last started building it. */
    runningAt: timestamp('running_at', { withTimezone: true }),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    /** Until when a ready export is kept. */
    keepUntil: timestamp('keep_until', { withTimezone: true }),
    /** When it stopped being live: ready, failed or cancelled. */
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /**
     * When the api dealt with telling its starter it was ready or failed: emailed them, or found
     * nothing to send (email not set up, or started on the command line). Empty until then.
     */
    toldAt: timestamp('told_at', { withTimezone: true }),
  },
  (table) => [
    // A person's own exports, newest first.
    index('exports_membership').on(table.membershipId, table.createdAt.desc(), table.id.desc()),
    // The worker's line and the clean-up: exports by state.
    index('exports_state').on(table.state, table.createdAt),
    check('exports_state_known', sql`${table.state} in (${quoted(exportStates)})`),
    check('exports_origin_known', sql`${table.origin} in (${quoted(exportOrigins)})`),
    check('exports_scope_known', sql`${table.scope} in (${quoted(exportScopes)})`),
    check('exports_versions_known', sql`${table.versions} in (${quoted(exportVersionChoices)})`),
    check(
      'exports_scope_whole',
      sql`(${table.scope} = 'selection') = (${table.documentIds} is not null)`,
    ),
    check(
      'exports_counts',
      sql`${table.documentCount} >= 0 and ${table.leftOutCount} >= 0 and ${table.documentsDone} between 0 and ${table.documentCount} and ${table.bytesWritten} >= 0 and ${table.tries} >= 0`,
    ),
    check(
      'exports_ready_whole',
      sql`${table.state} <> 'ready' or (${table.storageKey} is not null and ${table.sizeBytes} is not null and ${table.fileName} is not null and ${table.readyAt} is not null and ${table.keepUntil} is not null)`,
    ),
  ],
);
