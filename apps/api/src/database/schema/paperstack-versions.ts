import { pgTable, text } from 'drizzle-orm/pg-core';
import { time } from './columns.js';

/**
 * Which PaperStack versions have started on this database (ADR 0139): one row per version, with
 * when it last started. The api writes its row under the migrations' lock once its upgrade has
 * finished, never on a failed or refused start. Refusal messages and support read it, and so does
 * the "oldest PaperStack version I upgrade from" rule.
 */
export const paperstackVersions = pgTable('paperstack_versions', {
  version: text('version').primaryKey(),
  lastStartedAt: time('last_started_at'),
});
