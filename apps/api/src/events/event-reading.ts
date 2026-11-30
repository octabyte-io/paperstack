import { sql } from 'drizzle-orm';
import type { Transaction } from '../database/database.js';

/** The lock that lets one reader at a time make done marks, so a line never sees a later event first. */
const readLock = sql`hashtext('paperstack.events.read')`;

/**
 * Takes, in `tx`, the lock new events are read under: waits for a read under way to end, and keeps
 * the next one waiting until `tx` ends. The worker's reader holds it while it makes done marks; a
 * change to whether a plugin hears events holds it for its last, short steps, so the reader never
 * waits on a plugin's row (see `PluginLifecycle`).
 */
export async function holdEventReading(tx: Transaction): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${readLock})`);
}
