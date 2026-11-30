// AI's plugin data for the last settings problem (ADR 0066): one row per organization, the latest
// "fix the settings" failure of any run, for the Connection box's "Last problem" line. It keeps
// which problem it was, the model then asked (for "unknown model"), when it happened, and a
// fingerprint of the connection settings it happened under; never the provider's own words.
import { organizationId } from '@octabyte-io/paperstack-plugin-sdk/data';
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

import type { ProviderProblem } from '../provider-error.js';

/** The organization's last settings problem. */
export const settingsProblems = pgTable('settings_problems', {
  organizationId: organizationId().primaryKey(),
  /** Which "fix the settings" problem it was, as a fixed code from AI's own list. */
  problem: text('problem').$type<ProviderProblem>().notNull(),
  /** The model the run asked. */
  model: text('model').notNull(),
  happenedAt: timestamp('happened_at', { withTimezone: true }).notNull(),
  /**
   * A one-way hash of the connection settings it happened under (provider, address, model, key):
   * once they differ, the problem is no longer shown, as saving the settings may have fixed it.
   */
  fingerprint: text('fingerprint').notNull(),
});
