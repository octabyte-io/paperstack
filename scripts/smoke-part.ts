// Which half of `pnpm smoke` runs: `--part core` (every step but the browser tests and the email pass) or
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
export type SmokePart = 'all' | 'core' | 'browser';

/** The half `args` asks for with `--part`; throws on any other value. */
export function smokePart(args: readonly string[]): SmokePart {
  const at = args.indexOf('--part');
  if (at === -1) return 'all';
  const part = args[at + 1];
  if (part === 'core' || part === 'browser') return part;
  throw new Error(`pnpm smoke --part takes core or browser, not ${String(part)}`);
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
