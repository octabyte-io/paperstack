import { setTimeout as sleep } from 'node:timers/promises';
import type pg from 'pg';
import type { Database } from './database.js';

/**
 * The name of the backup database lock (ADR 0129): a PostgreSQL session-level advisory lock on
 * `hashtextextended('paperstack:backup', 0)`, so it ends by itself when its connection does. A
 * backup or a restore holds it not shared for its whole run; the clean-up of files waiting to be
 * deleted takes it shared, without waiting, only while it deletes, so it deletes nothing while a
 * backup or a restore holds it.
 */
const backupLockKey = 'paperstack:backup';

/** How long a backup or a restore waits between tries while the clean-up holds the lock shared. */
const retryEveryMs = 100;

/**
 * Takes the backup database lock shared, unless a backup or a restore holds it: answers the
 * function that lets it go again, or `undefined` then. Never waits.
 */
export const tryBackupLockShared = (database: Database) => database.tryLock(backupLockKey, true);

/**
 * Takes the backup database lock not shared on `client`, held until its connection ends: answers
 * `true` once taken, or `false` when a backup or a restore holds it. While the clean-up of files
 * waiting to be deleted holds it shared, it waits for that to end.
 */
export async function takeBackupLock(client: pg.ClientBase): Promise<boolean> {
  for (;;) {
    const { rows } = await client.query<{ taken: boolean; backupRunning: boolean }>(
      `select pg_try_advisory_lock(hashtextextended($1, 0)) as taken,
              exists (select 1 from pg_locks
                      where locktype = 'advisory' and mode = 'ExclusiveLock' and granted
                        and ((classid::bigint << 32) | objid::bigint) = hashtextextended($1, 0)
                        and pid <> pg_backend_pid()) as "backupRunning"`,
      [backupLockKey],
    );
    const [answer] = rows;
    if (answer?.taken === true) return true;
    if (answer?.backupRunning !== false) return false;
    await sleep(retryEveryMs);
  }
}
