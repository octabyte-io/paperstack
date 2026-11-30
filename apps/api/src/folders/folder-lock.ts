import { sql } from 'drizzle-orm';
import type { Transaction } from '../database/database.js';

/**
 * Waits for, then holds until the transaction ends, the organization's folder lock: every change
 * to the tree or to a folder's access holds it, so its checks see a settled tree and settled access.
 */
export async function lockFolders(tx: Transaction, organizationId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`paperstack:folders:${organizationId}`}, 0))`,
  );
}
