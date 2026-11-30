import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { id, time } from './columns.js';
import { installedPlugins } from './installed-plugins.js';

/**
 * Plugin tokens (ADR 0072): one row per token an installed plugin calls the API with in its
 * organization, kept apart from access tokens and never listed with them. Like an access token it
 * is found by `token_hash`, the SHA-256 hash (hex) of the token; the token itself is never stored.
 * It works until `expires_at`, an hour after it was made, unless `ended_at` is set first: turning
 * the plugin off or holding it off ends its tokens at once. Uninstalling the plugin removes its
 * tokens with it.
 */
export const pluginTokens = pgTable(
  'plugin_tokens',
  {
    id: id(),
    installedPluginId: uuid('installed_plugin_id')
      .notNull()
      .references(() => installedPlugins.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    createdAt: time('created_at'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('plugin_tokens_token_hash_unique').on(table.tokenHash),
    index('plugin_tokens_installed_plugin').on(table.installedPluginId),
  ],
);
