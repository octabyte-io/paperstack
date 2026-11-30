// OCR's plugin data for the words it read: one row per version and page. PaperStack keeps it in the
// plugin's own schema, with each row's organization filled in by the database.
import { organizationId } from '@octabyte-io/paperstack-plugin-sdk/data';
import { integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * The words OCR read on each page of a version: its document's id and its number, as the API names
 * it (plain values, never keys into PaperStack's own tables; a version's number never changes). A
 * newer read of the version replaces them; the plugin text handed in for the version is every
 * page's words, in page order.
 */
export const pageTexts = pgTable(
  'page_texts',
  {
    organizationId: organizationId(),
    documentId: uuid('document_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    /** The page's number, from 1. */
    page: integer('page').notNull(),
    /** The page's words; empty when it has none. */
    text: text('text').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.organizationId, table.documentId, table.versionNumber, table.page],
    }),
  ],
);
