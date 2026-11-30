import { pgTable, text } from 'drizzle-orm/pg-core';
import { time } from './columns.js';

/**
 * The PaperStack versions whose last start upgraded the database but failed on a step after the
 * commit (filling in missing short names, the plugins' logins and data), with when. Set by such a
 * failed start, so the next one that fails the same way asks to report it; emptied by a start that
 * finishes. Kept apart from `paperstack_versions`, which only a good start writes.
 */
export const unfinishedUpgrades = pgTable('unfinished_upgrades', {
  version: text('version').primaryKey(),
  failedAt: time('failed_at'),
});
