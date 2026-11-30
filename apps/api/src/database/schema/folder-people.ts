import { sql } from 'drizzle-orm';
import { check, index, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { time } from './columns.js';
import { folders } from './documents.js';
import { folderLevels, quotedLevels } from './levels.js';
import { memberships } from './organizations.js';

// A folder's people with access (see the ADR on folder access being decided in one place): one row
// per folder and membership. Rows point at the membership, so removing someone from the
// organization or deleting the folder clears them; a deactivated membership keeps its rows.

export const folderPeople = pgTable(
  'folder_people',
  {
    folderId: uuid('folder_id')
      .notNull()
      .references(() => folders.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => memberships.id, { onDelete: 'cascade' }),
    /** Any level; capped by the role on every request (see the ADR on a level never passing the role). */
    level: text('level', { enum: folderLevels }).notNull(),
    createdAt: time('created_at'),
  },
  (table) => [
    primaryKey({ columns: [table.folderId, table.membershipId] }),
    check(
      'folder_people_level_known',
      sql`${table.level} in (${sql.raw(quotedLevels(folderLevels))})`,
    ),
    /** Clears a removed membership's rows without reading the whole table. */
    index('folder_people_membership').on(table.membershipId),
  ],
);
