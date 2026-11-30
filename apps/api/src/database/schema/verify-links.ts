import { pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './organizations.js';

const time = (name: string) => timestamp(name, { withTimezone: true }).notNull();

/**
 * Verify links: at most one live link per user, emailed to prove the address is theirs. Like
 * invites, only the SHA-256 hash (hex) of the link's token is stored. A new link replaces the
 * user's row; using the link deletes it. Expired rows stay until replaced or used (no sweep).
 */
export const verifyLinks = pgTable(
  'verify_links',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    linkHash: text('link_hash').notNull(),
    /** When the link stops working: 3 days after it was made. */
    expiresAt: time('expires_at'),
    createdAt: time('created_at'),
  },
  (table) => [uniqueIndex('verify_links_link_hash_unique').on(table.linkHash)],
);
