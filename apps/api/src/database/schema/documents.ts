import { type SQL, sql } from 'drizzle-orm';
import { folderNameMaxLength } from '@paperstack/limits';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdBy, id, organizationId, time, tsvector } from './columns.js';
import { users } from './organizations.js';

// Documents, the versions holding their files (see the ADR on documents keeping their files in
// versions) and the folders they sit in (see the ADR on folders forming a tree through a parent
// link). The current version is the one with the highest `version_number`; there is no pointer.

/** Longest file name and title, in characters (code points). */
export const documentNameMaxLength = 255;

/** Longest Change note of a version, in characters (code points). */
export const versionChangeNoteMaxLength = 255;

/** Longest description, in characters (code points). */
export const documentDescriptionMaxLength = 2000;

/**
 * One field's words as search ranks them: folded like `search_names`, through the `search_words`
 * text search configuration (`unaccent`, then `simple`; the migration makes it), with `weight`.
 */
const rankedWords = (field: AnyPgColumn, weight: 'A' | 'B' | 'C'): SQL =>
  sql`setweight(to_tsvector('public.search_words'::regconfig, search_fold(${field})), '${sql.raw(weight)}')`;

const between = (column: AnyPgColumn, low: number, high: number) =>
  sql`char_length(${column}) between ${sql.raw(String(low))} and ${sql.raw(String(high))}`;

/** Longest folder name, in characters (code points), from the shared limits. */
export { folderNameMaxLength };

/**
 * Folders, each knowing only its parent; empty means the folder sits at the top. Deleting a folder
 * deletes the folders inside it.
 */
export const folders = pgTable(
  'folders',
  {
    id: id(),
    organizationId: organizationId(),
    parentId: uuid('parent_id').references((): AnyPgColumn => folders.id, {
      onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    /**
     * Whether only its people with access (`folder_people`) and the Owner and Admins see it. This
     * column alone says so, never whether it names anyone, so an emptied list stays limited.
     */
    limited: boolean('limited').notNull().default(false),
    createdBy: createdBy(),
    createdAt: time('created_at'),
    updatedAt: time('updated_at'),
  },
  (table) => [
    check('folders_name_length', between(table.name, 1, folderNameMaxLength)),
    check('folders_not_own_parent', sql`${table.parentId} <> ${table.id}`),
    // Finds a folder's subfolders and a name in one place. Not unique: names are unique only among
    // the folders a person can see, which the api checks under the folder lock (see the ADR on
    // hidden folders never blocking a name).
    index('folders_place').on(table.organizationId, table.parentId, sql`lower(${table.name})`),
  ],
);

export const documents = pgTable(
  'documents',
  {
    id: id(),
    organizationId: organizationId(),
    title: text('title').notNull(),
    /** What a download is saved as, with its extension. */
    fileName: text('file_name').notNull(),
    /** Plain text; empty means none. */
    description: text('description').notNull().default(''),
    /** The folder it sits in; empty means the top. Kept while in the trash, emptied when the folder is deleted. */
    folderId: uuid('folder_id').references(() => folders.id, { onDelete: 'set null' }),
    createdBy: createdBy(),
    createdAt: time('created_at'),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    updatedAt: time('updated_at'),
    // Both set while the document is in the trash, both empty while it is in use (see the ADR on
    // deleting moving a document to the trash).
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references(() => users.id, { onDelete: 'restrict' }),
    /**
     * Whether the trash shows it only to the Owner and Admins: set by deleting a folder some people
     * couldn't see while it held the document, cleared on restore (see the ADR on hidden folders
     * never blocking a name and the trash keeping their documents hidden).
     */
    leftToOwnerAndAdmins: boolean('left_to_owner_and_admins').notNull().default(false),
    /**
     * Whether only its people with access (`document_people`), the Owner and Admins see it, rather
     * than everyone who sees its folder (see the ADR on a document's access only narrowing its
     * folder's). The column, not having rows, says so: an emptied list stays limited.
     */
    limited: boolean('limited').notNull().default(false),
    /**
     * What search finds a document by: its title, file name and description, lowercased, without
     * accents and with punctuation as spaces (`search_fold`, a function the migration makes).
     * Postgres keeps it up to date.
     */
    searchNames: text('search_names')
      .notNull()
      .generatedAlwaysAs(
        (): SQL =>
          sql`search_fold(${documents.title} || ' ' || ${documents.fileName} || ' ' || ${documents.description})`,
      ),
    /**
     * How search ranks a document: the words of its title (weight A), file name (B) and
     * description (C), each word kept whole so a search word can match its start. Postgres keeps
     * it up to date.
     */
    searchRanks: tsvector('search_ranks')
      .notNull()
      .generatedAlwaysAs(
        (): SQL =>
          sql`${rankedWords(documents.title, 'A')} || ${rankedWords(documents.fileName, 'B')} || ${rankedWords(documents.description, 'C')}`,
      ),
  },
  (table) => [
    check('documents_title_length', between(table.title, 1, documentNameMaxLength)),
    check('documents_file_name_length', between(table.fileName, 1, documentNameMaxLength)),
    check(
      'documents_description_length',
      between(table.description, 0, documentDescriptionMaxLength),
    ),
    check(
      'documents_deleted_together',
      sql`(${table.deletedAt} is null) = (${table.deletedBy} is null)`,
    ),
    // The list: one organization's documents in use, newest first.
    index('documents_list')
      .on(table.organizationId, table.createdAt.desc(), table.id.desc())
      .where(sql`${table.deletedAt} is null`),
    // A folder's view: the documents in use directly in one folder (or at the top), newest first.
    index('documents_folder')
      .on(table.organizationId, table.folderId, table.createdAt.desc(), table.id.desc())
      .where(sql`${table.deletedAt} is null`),
    // Search: one organization's documents in use whose names hold a word (`pg_trgm`; `btree_gin`
    // for the organization id).
    index('documents_search')
      .using('gin', table.organizationId, sql`${table.searchNames} gin_trgm_ops`)
      .where(sql`${table.deletedAt} is null`),
    // The trash: one organization's trashed documents, newest-trashed first.
    index('documents_trash')
      .on(table.organizationId, table.deletedAt.desc(), table.id.desc())
      .where(sql`${table.deletedAt} is not null`),
  ],
);

export const documentVersions = pgTable(
  'document_versions',
  {
    id: id(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id),
    organizationId: organizationId(),
    versionNumber: integer('version_number').notNull(),
    /** The name the file was uploaded under, with its extension. */
    fileName: text('file_name').notNull(),
    /** What changed, one line; empty means none. Fixed once saved. */
    changeNote: text('change_note').notNull().default(''),
    /** Where the file is kept: `<organizationId>/<documentId>/<versionId>`, never reused. */
    storageKey: text('storage_key').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    /** SHA-256 of the stored bytes, 64 lowercase hex characters. */
    sha256: text('sha256').notNull(),
    createdBy: createdBy(),
    createdAt: time('created_at'),
    /**
     * Where the version's thumbnail is kept (`<storageKey>-thumbnail`), once made; empty until then.
     * Made once and never changed.
     */
    thumbnailKey: text('thumbnail_key'),
    /** When making the thumbnail failed for good; the reason is logged, not kept. */
    thumbnailFailedAt: timestamp('thumbnail_failed_at', { withTimezone: true }),
    /**
     * The number of the older version whose file this one is a copy of (restoring a version);
     * empty for an uploaded file.
     */
    restoredFrom: integer('restored_from'),
  },
  (table) => [
    check('document_versions_version_number_positive', sql`${table.versionNumber} >= 1`),
    check('document_versions_file_name_length', between(table.fileName, 1, documentNameMaxLength)),
    check(
      'document_versions_change_note_length',
      between(table.changeNote, 0, versionChangeNoteMaxLength),
    ),
    check(
      'document_versions_storage_key_length',
      sql`char_length(${table.storageKey}) between 1 and 1024`,
    ),
    check(
      'document_versions_mime_type_length',
      sql`char_length(${table.mimeType}) between 1 and 255`,
    ),
    check('document_versions_size_bytes_not_negative', sql`${table.sizeBytes} >= 0`),
    check('document_versions_sha256_hex', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
    check(
      'document_versions_restored_from_older',
      sql`${table.restoredFrom} >= 1 and ${table.restoredFrom} < ${table.versionNumber}`,
    ),
    uniqueIndex('document_versions_document_version_unique').on(
      table.documentId,
      table.versionNumber,
    ),
    uniqueIndex('document_versions_storage_key_unique').on(table.storageKey),
    // The duplicate check: one organization's versions holding given bytes. Not unique, since
    // the same file may be kept more than once.
    index('document_versions_sha256').on(table.organizationId, table.sha256),
  ],
);
