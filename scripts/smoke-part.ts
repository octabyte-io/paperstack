// Which half of `pnpm smoke` runs (and, for the browser half, which share of its tests): `--part core` (every step but the browser tests and the email pass) or
// `--part browser` (the browser tests, the email pass and the `@deactivate` test), or all of it. The release
// runs the halves side by side, each on a fresh stack of its own: both start the stack and finish setup, and
// only the core half runs the passes on installs of their own (`otherInstallPasses`).
import { backupPassOnItsOwn } from './smoke-backup.ts';
import { commandLinePass } from './smoke-command-line.ts';
import { composeResult } from './smoke-compose.ts';
import { exportPassOnItsOwn } from './smoke-export.ts';
import { hardeningHolds } from './smoke-hardening.ts';
import { secretsKeyIsRequired } from './smoke-plugin-settings.ts';
import { rescueCommand } from './smoke-rescue.ts';

/** Which half of the smoke test runs, or all of it. */
type SmokePart = 'all' | 'core' | 'browser';

/** What `pnpm smoke` runs: a half, or all of it, and for the browser half which share of its tests. */
export interface SmokeRun {
  readonly part: SmokePart;
  /**
   * `--shard <i>/<n>`, browser half only: the i-th of n shares of the browser tests (Playwright's own
   * `--shard`, whole files in file order), each on a stack of its own. The last share also runs the
   * email pass and the `@deactivate` test.
   */
  readonly shard?: { readonly index: number; readonly total: number };
}

/** The value after `flag` in `args`, or undefined without the flag. */
const valueOf = (args: readonly string[], flag: string) => {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : String(args[at + 1]);
};

/** What `args` asks for with `--part` and `--shard`; throws on any other value. */
export function smokeRun(args: readonly string[]): SmokeRun {
  const part = valueOf(args, '--part') ?? 'all';
  if (part !== 'all' && part !== 'core' && part !== 'browser') {
    throw new Error(`pnpm smoke --part takes core or browser, not ${part}`);
  }
  const shard = valueOf(args, '--shard');
  if (shard === undefined) return { part };
  const [index = NaN, total = NaN] = /^(\d+)\/(\d+)$/.exec(shard)?.slice(1).map(Number) ?? [];
  if (part !== 'browser' || !(index >= 1 && index <= total)) {
    throw new Error(
      `pnpm smoke --shard <i>/<n> goes with --part browser, 1 <= i <= n, not ${shard}`,
    );
  }
  return { part, shard: { index, total } };
}

/**
 * The core half's steps between setup and the Viewer: the rescue command, the hardening checks, and the
 * command line, backup, export and secrets key passes, most on installs of their own.
 */
export async function otherInstallPasses(
  owner: Parameters<typeof hardeningHolds>[0] & { readonly email: string },
): Promise<void> {
  const composeCaptured = (args: string[]) =>
    composeResult(args, { stdout: 'pipe', stderr: 'pipe' });
  await rescueCommand(composeCaptured, owner.email);
  await hardeningHolds(owner);
  await commandLinePass();
  await backupPassOnItsOwn();
  await exportPassOnItsOwn();
  await secretsKeyIsRequired(composeCaptured);
}
