import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { type Scope, scopes } from '../../roles/scopes.js';
import { id, organizationId, time } from './columns.js';
import { users } from './organizations.js';

const moment = (name: string) => timestamp(name, { withTimezone: true });

/** A user who did something to the plugin; a user is never deleted. */
const doneBy = (name: string) => uuid(name).references(() => users.id, { onDelete: 'restrict' });

/**
 * Installed plugins (see the glossary's Installed plugin and ADR 0077): one row per plugin per
 * organization, by the plugin's fixed name. A plugin only in the plugins folder is available and
 * has no row; uninstalling deletes it. Problems ("Can't be read", "Doesn't fit this PaperStack",
 * "Missing") are worked out from the folder and this row, never saved.
 */
export const installedPlugins = pgTable(
  'installed_plugins',
  {
    id: id(),
    organizationId: organizationId(),
    /** The plugin's fixed name, from its manifest. */
    name: text('name').notNull(),
    /** The version taken in: at install, then at each api start that finds another one. */
    version: text('version').notNull(),
    /** The on/off switch; installed plugins start off. */
    enabled: boolean('enabled').notNull().default(false),
    installedBy: doneBy('installed_by').notNull(),
    installedAt: time('installed_at'),
    /** Who last turned it on or off, and when; both empty until it first is. */
    switchedBy: doneBy('switched_by'),
    switchedAt: moment('switched_at'),
    /** The scopes approved for it (ADR 0073), with who approved them and when; empty until then. */
    approvedScopes: text('approved_scopes')
      .array()
      .$type<Scope[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    approvedBy: doneBy('approved_by'),
    approvedAt: moment('approved_at'),
  },
  (table) => [
    uniqueIndex('installed_plugins_organization_name_unique').on(table.organizationId, table.name),
    check(
      'installed_plugins_switched_together',
      sql`(${table.switchedBy} is null) = (${table.switchedAt} is null)`,
    ),
    check(
      'installed_plugins_approved_together',
      sql`(${table.approvedBy} is null) = (${table.approvedAt} is null)`,
    ),
    check(
      'installed_plugins_approved_scopes_known',
      sql`${table.approvedScopes} <@ array[${sql.raw(scopes.map((scope) => `'${scope}'`).join(', '))}]::text[]`,
    ),
  ],
);
