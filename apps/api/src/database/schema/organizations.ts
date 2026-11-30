import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { defaultLevels, quotedLevels } from './levels.js';
import { slugMaxLength, slugMinLength, slugPattern } from '../../organization/slug.js';

// Organizations, users and the memberships linking them (see the ADR on users joining organizations
// through memberships). Length limits are enforced here as well as in the api's schemas.

const id = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);
const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

export const organizations = pgTable(
  'organizations',
  {
    id: id(),
    name: text('name').notNull(),
    /**
     * Unique across the database. May be empty only until the api's boot fills it in for an
     * organization made before slugs existed; the api never writes an empty one.
     */
    slug: text('slug'),
    /** The current logo's id, naming its stored PNG; empty when the organization has no logo. */
    logoId: uuid('logo_id'),
    /**
     * What everyone gets in a folder that doesn't name them, and at the top (see the ADR on the
     * closest folder that names someone deciding their level): View to Delete, never Manage access.
     */
    defaultLevel: text('default_level', { enum: defaultLevels }).notNull().default('delete'),
    ...timestamps,
  },
  (table) => [
    check('organizations_name_length', sql`char_length(${table.name}) between 1 and 100`),
    check(
      'organizations_slug_format',
      sql`char_length(${table.slug}) between ${sql.raw(String(slugMinLength))} and ${sql.raw(String(slugMaxLength))} and ${table.slug} ~ '${sql.raw(slugPattern)}'`,
    ),
    uniqueIndex('organizations_slug_unique').on(table.slug),
    check(
      'organizations_default_level_known',
      sql`${table.defaultLevel} in (${sql.raw(quotedLevels(defaultLevels))})`,
    ),
  ],
);

/** Longest a user's name may be, in characters. */
export const userNameMaxLength = 100;

export const users = pgTable(
  'users',
  {
    id: id(),
    name: text('name').notNull(),
    /** Stored as typed; unique ignoring case. */
    email: text('email').notNull(),
    /** A PHC string (Argon2id); empty until the user has a password. */
    passwordHash: text('password_hash'),
    /** Set on every successful sign-in; empty until the first. */
    lastSignedInAt: timestamp('last_signed_in_at', { withTimezone: true }),
    /** When the user proved the email address is theirs; empty while unverified. */
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    check(
      'users_name_length',
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(userNameMaxLength))}`,
    ),
    check('users_email_length', sql`char_length(${table.email}) <= 254`),
    uniqueIndex('users_email_lower_unique').on(sql`lower(${table.email})`),
  ],
);

/** The roles a membership can have in an organization; the table refuses any other. */
export const membershipRoles = ['owner', 'admin', 'member', 'viewer'] as const;
export type MembershipRole = (typeof membershipRoles)[number];

const quotedRoles = membershipRoles.map((role) => `'${role}'`).join(', ');

/** A check that `role` holds one of {@link membershipRoles}. */
export const roleKnown = (name: string, role: AnyPgColumn) =>
  check(name, sql`${role} in (${sql.raw(quotedRoles)})`);

export const memberships = pgTable(
  'memberships',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: text('role', { enum: membershipRoles }).notNull(),
    /** When the membership was deactivated; empty while it is active (see the deactivation ADR). */
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    roleKnown('memberships_role_known', table.role),
    /** The owner is never deactivated, so the organization can't be locked out. */
    check(
      'memberships_owner_active',
      sql`${table.role} <> 'owner' or ${table.deactivatedAt} is null`,
    ),
    uniqueIndex('memberships_user_organization_unique').on(table.userId, table.organizationId),
    /** One owner per organization. */
    uniqueIndex('memberships_one_owner')
      .on(table.organizationId)
      .where(sql`${table.role} = 'owner'`),
    /** The people list's order: oldest joined first. */
    index('memberships_list').on(table.organizationId, table.createdAt, table.id),
  ],
);
