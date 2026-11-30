// Auto-tag's plugin data: one record per tag it added. PaperStack keeps it in the plugin's own
// schema, with each row's organization filled in by the database.
import { organizationId } from '@octabyte-io/paperstack-plugin-sdk/data';
import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Each tag auto-tag added: to which document (its id as the API gives it, a plain value, never a
 * key into PaperStack's own tables), the tag's name, why, and when.
 */
export const taggedDocuments = pgTable(
  'tagged_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: organizationId(),
    documentId: uuid('document_id').notNull(),
    tagName: text('tag_name').notNull(),
    /** Why the tag was added, such as "File type is PDF". */
    reason: text('reason').notNull(),
    /** The version number of the file tagged; empty on records kept before it was noted. */
    versionNumber: integer('version_number'),
    taggedAt: timestamp('tagged_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('tagged_documents_document_idx').on(table.organizationId, table.documentId)],
);
