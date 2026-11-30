import type pg from 'pg';
import type { Clock } from '../clock/clock.js';

// A start that upgraded the database but failed after the commit leaves a note, so the next start
// knows when it fails the same way in a row; a start that finishes clears every note. The version
// rows stay for good starts only.

/**
 * Notes that PaperStack `version`'s start failed after the commit, at the time `clock` reads now;
 * answers whether one already had.
 */
export async function noteUnfinishedUpgrade(
  client: pg.ClientBase,
  version: string,
  clock: Pick<Clock, 'now'>,
): Promise<boolean> {
  const { rows } = await client.query<{ found: boolean }>(
    'select exists (select from unfinished_upgrades) as found',
  );
  await client.query(
    `insert into unfinished_upgrades (version, failed_at) values ($1, $2)
     on conflict (version) do update set failed_at = excluded.failed_at`,
    [version, clock.now()],
  );
  return rows[0]?.found === true;
}

/** Clears the notes of failed starts, once a start has finished. */
export async function clearUnfinishedUpgrades(client: pg.ClientBase): Promise<void> {
  await client.query('delete from unfinished_upgrades');
}
