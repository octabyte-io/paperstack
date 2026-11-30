import { pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './organizations.js';

const time = (name: string) => timestamp(name, { withTimezone: true }).notNull();

/**
 * Each user's one live reset link. Like sessions and invites, only the SHA-256 hash (hex) of the
 * link's token is stored. Making a new link overwrites the row, so the older link dies; a used link
 * is a deleted row; an expired one is cleared out by the daily sweep.
 */
export const passwordResets = pgTable(
  'password_resets',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    linkHash: text('link_hash').notNull(),
    createdAt: time('created_at'),
    /** When the link stops working: 1 hour after it was made. */
    expiresAt: time('expires_at'),
  },
  (table) => [uniqueIndex('password_resets_link_hash_unique').on(table.linkHash)],
);
