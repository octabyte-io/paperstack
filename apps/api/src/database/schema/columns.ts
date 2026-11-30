import { sql } from 'drizzle-orm';
import { customType, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations, users } from './organizations.js';

// Columns many tables share, so each is spelled the same way everywhere.

/** A row's id: a time-ordered uuid the database makes. */
export const id = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);

/** A moment, with its time zone, set to now when left out. */
export const time = (name: string) =>
  timestamp(name, { withTimezone: true }).notNull().defaultNow();

/** The organization a row belongs to. */
export const organizationId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id);

/** Who made the row; a user who made something is never deleted. */
export const createdBy = () =>
  uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' });

/** A Postgres full-text `tsvector`; only Postgres reads it, so the api never selects it. */
export const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });
