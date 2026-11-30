import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizationId, time, tsvector } from './columns.js';
import { documentVersions } from './documents.js';

// The words of each version: its file text, read from the file (ADR 0027), and the plugin text
// plugins hand in (ADR 0114). A version has at most one `file` row, and one `plugin` row per plugin
// name. No `file` row means the version's file has not been read yet.

/** A Postgres text search configuration, such as `search_words`, named by the api as text. */
const regconfig = customType<{ data: string }>({ dataType: () => 'regconfig' });

export const documentVersionTexts = pgTable(
  'document_version_texts',
  {
    /** The version whose file was read; its rows go when it is deleted for good. */
    versionId: uuid('version_id')
      .notNull()
      .references(() => documentVersions.id, { onDelete: 'cascade' }),
    /**
     * Where the words came from: `file`, the text the file itself holds, or `plugin`, the text the
     * plugin `pluginName` handed in.
     */
    source: text('source').notNull(),
    /**
     * The fixed name of the plugin that handed in a `plugin` row's words, which owns the row whether
     * the plugin is installed or not; empty for a `file` row.
     */
    pluginName: text('plugin_name').notNull().default(''),
    organizationId: organizationId(),
    /**
     * The text search configuration the words were split with: `search_words` for now, the one
     * search ranks names with (`unaccent`, then `simple`).
     */
    config: regconfig('config').notNull(),
    /**
     * The tidied text, at most its first 1,000,000 characters and always exactly what `tsv`
     * indexes; empty for a file read fine with no words (or a plugin that found none), and for a
     * failure.
     */
    body: text('body').notNull(),
    /**
     * Whether `body` is shorter than the text read from the file: cut at 1,000,000 characters,
     * halved when Postgres refused its words as too many, or cut at the reader's output cap.
     */
    cut: boolean('cut').notNull().default(false),
    /** `to_tsvector(config, body)`; empty when reading failed for good, so it never matches. */
    tsv: tsvector('tsv'),
    /** When reading the file failed for good; the reason is logged, not kept. Never on a `plugin` row. */
    failedAt: timestamp('failed_at', { withTimezone: true }),
    /** When the row was saved: for a `plugin` row, when its plugin last handed in different text. */
    createdAt: time('created_at'),
  },
  (table) => [
    primaryKey({ columns: [table.versionId, table.source, table.pluginName] }),
    check('document_version_texts_source', sql`${table.source} in ('file', 'plugin')`),
    check(
      'document_version_texts_plugin_named',
      sql`(${table.source} = 'plugin') = (${table.pluginName} <> '')`,
    ),
    check(
      'document_version_texts_plugin_not_failed',
      sql`${table.source} = 'file' or ${table.failedAt} is null`,
    ),
    check(
      'document_version_texts_read_or_failed',
      sql`(${table.failedAt} is null) = (${table.tsv} is not null)`,
    ),
    check(
      'document_version_texts_failed_empty',
      sql`${table.failedAt} is null or ${table.body} = ''`,
    ),
    check(
      'document_version_texts_failed_not_cut',
      sql`${table.failedAt} is null or not ${table.cut}`,
    ),
    // Search: the versions whose words match.
    index('document_version_texts_tsv').using('gin', table.tsv),
  ],
);
