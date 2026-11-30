import { pgTable, text } from 'drizzle-orm/pg-core';
import { time } from './columns.js';

/**
 * Files waiting to be deleted (ADR 0129): the storage keys of files whose rows are already gone
 * (a document deleted for good, a replaced or removed logo), listed in the same transaction. The
 * background clean-up deletes each from storage, then its row; one that fails to delete stays
 * listed and is tried again. It deletes nothing while a backup holds the backup database lock.
 */
export const filesToDelete = pgTable('files_to_delete', {
  key: text('key').primaryKey(),
  listedAt: time('listed_at'),
});
