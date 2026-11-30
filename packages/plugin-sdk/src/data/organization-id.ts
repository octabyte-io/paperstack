import { sql } from 'drizzle-orm';
import { uuid } from 'drizzle-orm/pg-core';

/**
 * The transaction-local setting naming the organization a plugin's work is for. PaperStack, never
 * plugin code, sets it on each transaction of `ctx.db`; after the transaction PostgreSQL reads it
 * as `''`, which means "no organization".
 */
export const organizationSetting = 'paperstack.organization_id';

/**
 * The `organization_id` column every plugin table must have (ADR 0071). Its default is the
 * organization set for the transaction, so plugin code never writes it; row-level security keeps
 * each organization to its own rows, and with no organization set nothing can be inserted.
 *
 * ```ts
 * export const taggings = pgTable('taggings', {
 *   id: uuid().primaryKey().defaultRandom(),
 *   organizationId: organizationId(),
 *   documentId: uuid().notNull(),
 * });
 * ```
 */
export function organizationId() {
  return uuid('organization_id')
    .notNull()
    .default(sql.raw(`nullif(current_setting('${organizationSetting}', true), '')::uuid`));
}
