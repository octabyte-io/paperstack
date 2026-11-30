import { sql } from 'drizzle-orm';
import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './organizations.js';

const time = (name: string) => timestamp(name, { withTimezone: true }).notNull();

/**
 * Signed-in browsers. A session is found by `token_hash`, the SHA-256 hash (hex) of the session
 * token the browser holds in its cookie; the token itself is never stored, so a copy of the database
 * can't sign anyone in. The hash never leaves the sessions service: `id` is the public id.
 * No organization or membership here: the guard looks the membership up on each request.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    tokenHash: text('token_hash').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: time('created_at'),
    lastSeenAt: time('last_seen_at'),
    expiresAt: time('expires_at'),
    /** Read for the browser and system names the sessions list shows; never sent as is. */
    userAgent: text('user_agent'),
    ip: text('ip'),
  },
  (table) => [
    uniqueIndex('sessions_token_hash_unique').on(table.tokenHash),
    // Matches the sessions list: one user's sessions by last active, then signed in, then id.
    index('sessions_list').on(
      table.userId,
      table.lastSeenAt.desc(),
      table.createdAt.desc(),
      table.id.desc(),
    ),
  ],
);
