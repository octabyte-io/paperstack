import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { membershipRoles, organizations, roleKnown, users } from './organizations.js';

// Invites live apart from users until accepted (see the ADR on invites). Like sessions, only the
// SHA-256 hash (hex) of the link's token is stored. Whether an invite is pending or expired is
// worked out from `expires_at`, never stored.

const time = (name: string) => timestamp(name, { withTimezone: true }).notNull();
const user = (name: string) =>
  uuid(name)
    .notNull()
    .references(() => users.id);

export const invites = pgTable(
  'invites',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    /** Stored as typed after trimming; one invite per email per organization, ignoring case. */
    email: text('email').notNull(),
    /** The role the person gets on accepting. */
    role: text('role', { enum: membershipRoles }).notNull(),
    /** Who created the invite; never changes. */
    invitedBy: user('invited_by'),
    /** The SHA-256 hash of the live link's token; a new link overwrites it. */
    linkHash: text('link_hash').notNull(),
    /** Who made the live link. */
    linkMadeBy: user('link_made_by'),
    sentAt: time('sent_at'),
    /** When the live link stops working: 7 days after it was made. */
    expiresAt: time('expires_at'),
    createdAt: time('created_at').defaultNow(),
  },
  (table) => [
    check('invites_email_length', sql`char_length(${table.email}) <= 254`),
    roleKnown('invites_role_known', table.role),
    uniqueIndex('invites_link_hash_unique').on(table.linkHash),
    uniqueIndex('invites_organization_email_unique').on(
      table.organizationId,
      sql`lower(${table.email})`,
    ),
    // The list: one organization's invites, newest first.
    index('invites_list').on(table.organizationId, table.createdAt.desc(), table.id.desc()),
  ],
);
