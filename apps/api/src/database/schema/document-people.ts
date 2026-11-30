import { sql } from 'drizzle-orm';
import { check, index, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { time } from './columns.js';
import { documents } from './documents.js';
import { folderLevels, quotedLevels } from './levels.js';
import { memberships } from './organizations.js';

// A limited document's people with access (see the ADR on a document's access being its own table
// checked inside Sight): one row per document and membership. Rows point at the document and the
// membership, so deleting the document for good or removing someone from the organization clears
// them; a deactivated membership keeps its rows.

export const documentPeople = pgTable(
  'document_people',
  {
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => memberships.id, { onDelete: 'cascade' }),
    /** Any level; capped by the folder level and the role on every request. */
    level: text('level', { enum: folderLevels }).notNull(),
    createdAt: time('created_at'),
  },
  (table) => [
    primaryKey({ columns: [table.documentId, table.membershipId] }),
    check(
      'document_people_level_known',
      sql`${table.level} in (${sql.raw(quotedLevels(folderLevels))})`,
    ),
    /** Trims someone off documents, and clears a removed membership's rows, without a full read. */
    index('document_people_membership').on(table.membershipId),
  ],
);
