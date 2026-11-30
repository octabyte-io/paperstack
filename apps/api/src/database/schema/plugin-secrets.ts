import { pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { id, time } from './columns.js';
import { installedPlugins } from './installed-plugins.js';
import { users } from './organizations.js';

/**
 * Plugin secrets (see the glossary's Plugin secret and ADR 0060): one row per secret an Owner or
 * Admin set for an installed plugin in their organization, by the setting's key, with who set it
 * and when. The value is only ever stored locked by the secrets module, bound to the organization,
 * the plugin's manifest name and the key; clearing a secret deletes its row, and uninstalling the
 * plugin removes its rows with it.
 */
export const pluginSecrets = pgTable(
  'plugin_secrets',
  {
    id: id(),
    installedPluginId: uuid('installed_plugin_id')
      .notNull()
      .references(() => installedPlugins.id, { onDelete: 'cascade' }),
    /** The setting's key, from the manifest's settings list. */
    key: text('key').notNull(),
    /** The locked value, `v1.<keyId>.<iv>.<ciphertext+tag>`; never the secret itself. */
    value: text('value').notNull(),
    /** Who last set or replaced it (a user is never deleted), and when. */
    setBy: uuid('set_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    setAt: time('set_at'),
  },
  (table) => [
    uniqueIndex('plugin_secrets_installed_plugin_key_unique').on(
      table.installedPluginId,
      table.key,
    ),
  ],
);
