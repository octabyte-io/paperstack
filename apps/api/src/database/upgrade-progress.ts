import { Logger } from '@nestjs/common';
import type { Clock } from '../clock/clock.js';
import { repeat } from '../clock/repeat.js';
import type { DatabaseState } from './database-check.js';

// What the api says while it upgrades the database, so a long but healthy upgrade on a big
// database never looks like a failure (ADR 0139): a line when it starts, one every 30 seconds
// while it works, and one at the end. The time is the clock's, so a test can move it.

/** How long between two "Still upgrading" lines. */
const stillEvery = 30 * 1000;
/** How often the clock is read to see whether the next line is due. */
const lookEvery = 1000;

const logger = new Logger('Migrations');

/** An upgrade being told: `finish` says it is done, `stop` ends the lines without saying so. */
export interface UpgradeProgress {
  finish(): void;
  stop(): void;
}

/**
 * Whether starting on a database in `state` is a real upgrade: it was migrated before and has core
 * migrations pending (not when nothing is pending, nor when an empty database is set up).
 */
export const isRealUpgrade = (state: DatabaseState): boolean =>
  state.migrated && state.missingMigrations > 0;

/**
 * Starts telling the upgrade of a database in `state` to PaperStack `own`, when it is a real one
 * (`isRealUpgrade`). Otherwise it says nothing.
 */
export function startUpgradeProgress(
  state: DatabaseState,
  own: string,
  clock: Pick<Clock, 'now'>,
): UpgradeProgress {
  if (!isRealUpgrade(state)) return { finish: () => {}, stop: () => {} };
  const previous = state.versions[0];
  const from = previous === undefined ? 'your previous PaperStack' : `PaperStack ${previous}`;
  const steps =
    state.missingMigrations === 1 ? '1 step' : `${String(state.missingMigrations)} steps`;
  logger.log(
    `Upgrading the database from ${from} to PaperStack ${own} (${steps}). This can take a while on a big database: leave PaperStack running.`,
  );
  const startedAt = clock.now().getTime();
  const elapsed = () => clock.now().getTime() - startedAt;
  let nextAt = stillEvery;
  const stop = repeat(() => {
    const now = elapsed();
    if (now < nextAt) return;
    logger.log(`Still upgrading (${minutes(now)})…`);
    while (nextAt <= now) nextAt += stillEvery;
  }, lookEvery);
  return {
    finish() {
      stop();
      logger.log(`Upgraded the database to PaperStack ${own} in ${minutes(elapsed())}.`);
    },
    stop,
  };
}

/** `ms` in whole minutes as the admin reads them: "3 min", or "less than 1 min". */
function minutes(ms: number): string {
  const whole = Math.round(ms / 60_000);
  return whole === 0 ? 'less than 1 min' : `${String(whole)} min`;
}
