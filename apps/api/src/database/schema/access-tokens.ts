import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { scopes } from '../../roles/scopes.js';
import { id, time } from './columns.js';
import { membershipRoles, memberships, roleKnown } from './organizations.js';

/** Longest an access token's name may be, in characters. */
export const accessTokenNameMaxLength = 100;

const moment = (name: string) => timestamp(name, { withTimezone: true });

/**
 * Access tokens (see the glossary): one row per token, belonging to one membership, and so to one
 * user in one organization. Like sessions, a token is found by `token_hash`, the SHA-256 hash (hex)
 * of the token; the token itself is never stored, and nor is any password hash or pepper. `hint`
 * (its last 4 characters) and `id` are how it is named anywhere, logs included. A token is working
 * while not revoked, not expired and its membership is active; otherwise it has ended for good.
 */
export const accessTokens = pgTable(
  'access_tokens',
  {
    id: id(),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => memberships.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** The scopes it was made with, never changed afterwards. */
    scopes: text('scopes').array().notNull(),
    tokenHash: text('token_hash').notNull(),
    hint: text('hint').notNull(),
    createdAt: time('created_at'),
    expiresAt: moment('expires_at').notNull(),
    /** When, from where and by which program it was last used; all empty until first use. */
    lastUsedAt: moment('last_used_at'),
    lastUsedIp: text('last_used_ip'),
    lastUsedProgram: text('last_used_program'),
    /** When the "ends in 7 days" reminder went out; empty until it has. */
    reminderSentAt: moment('reminder_sent_at'),
    revokedAt: moment('revoked_at'),
    /** Who revoked it, named as they were then; all empty while it isn't revoked. */
    revokedByUserId: uuid('revoked_by_user_id'),
    revokedByName: text('revoked_by_name'),
    revokedByRole: text('revoked_by_role', { enum: membershipRoles }),
  },
  (table) => [
    uniqueIndex('access_tokens_token_hash_unique').on(table.tokenHash),
    // One person's tokens in one organization, newest made first.
    index('access_tokens_membership').on(
      table.membershipId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    check(
      'access_tokens_name_length',
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(accessTokenNameMaxLength))}`,
    ),
    check('access_tokens_hint_length', sql`char_length(${table.hint}) = 4`),
    check(
      'access_tokens_scopes_known',
      sql`cardinality(${table.scopes}) >= 1 and ${table.scopes} <@ array[${sql.raw(scopes.map((scope) => `'${scope}'`).join(', '))}]::text[]`,
    ),
    roleKnown('access_tokens_revoked_by_role_known', table.revokedByRole),
  ],
);
