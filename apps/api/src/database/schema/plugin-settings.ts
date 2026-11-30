import { jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { id } from './columns.js';
import { installedPlugins } from './installed-plugins.js';

/**
 * Plugin settings (see the glossary's Plugin setting): one row per value an Owner or Admin saved
 * for an installed plugin in their organization, by the setting's key from the plugin's manifest.
 * A default is never stored, only a value someone saved; clearing one back to its default deletes
 * its row. Rows belong to their installed plugin, so uninstalling it removes them with it.
 */
export const pluginSettings = pgTable(
  'plugin_settings',
  {
    id: id(),
    installedPluginId: uuid('installed_plugin_id')
      .notNull()
      .references(() => installedPlugins.id, { onDelete: 'cascade' }),
    /** The setting's key, from the manifest's settings list. */
    key: text('key').notNull(),
    /** The saved value, as JSON: text, a number, true or false, or a choice's value. */
    value: jsonb('value').notNull(),
  },
  (table) => [
    uniqueIndex('plugin_settings_installed_plugin_key_unique').on(
      table.installedPluginId,
      table.key,
    ),
  ],
);
