// Which part of `pnpm smoke` runs: `--part core` (every step but the browser tests and the email pass),
// `--part browser` (the browser tests, the email pass and the `@deactivate` test), or all of it; and for
// the browser half, `--share <n>`, one share of its test files (`browserShares`). The release runs the
// core half and each share side by side, each on a fresh stack of its own: each starts the stack and
// finishes setup, and only the core half runs the passes on installs of their own (`otherInstallPasses`).
import { readdirSync } from 'node:fs';

import { backupPassOnItsOwn } from './smoke-backup.ts';
import { commandLinePass } from './smoke-command-line.ts';
import { composeResult } from './smoke-compose.ts';
import { exportPassOnItsOwn } from './smoke-export.ts';
import { hardeningHolds } from './smoke-hardening.ts';
import { secretsKeyIsRequired } from './smoke-plugin-settings.ts';
import { rescueCommand } from './smoke-rescue.ts';

/** Which half of the smoke test runs, or all of it. */
type SmokePart = 'all' | 'core' | 'browser';

/**
 * Where each share of the browser tests after the first begins, by spec file: a share runs the files
 * (in file order, as Playwright runs them) from its start up to the next share's. Later files lean on
 * what earlier ones leave behind (the `uploaded-*` files build on "Water bill"), so a share starts
 * only at a file that needs nothing from an earlier one. The last share also runs the email pass and
 * the `@deactivate` test.
 */
export const browserShareStarts = ['plugin-ocr-scans.spec.ts', 'sign-out-browsers.spec.ts'];

/** How many shares the browser tests come in. */
export const browserShareCount = browserShareStarts.length + 1;

/** What `pnpm smoke` runs: a half, or all of it, and for the browser half which share of its tests. */
export interface SmokeRun {
  readonly part: SmokePart;
  /** `--share <n>`, browser half only: share n (from 1) of the browser tests, on a stack of its own. */
  readonly share?: number;
}

/** The value after `flag` in `args`, or undefined without the flag. */
const valueOf = (args: readonly string[], flag: string) => {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : String(args[at + 1]);
};

/** What `args` asks for with `--part` and `--share`; throws on any other value. */
export function smokeRun(args: readonly string[]): SmokeRun {
  const part = valueOf(args, '--part') ?? 'all';
  if (part !== 'all' && part !== 'core' && part !== 'browser') {
    throw new Error(`pnpm smoke --part takes core or browser, not ${part}`);
  }
  const share = valueOf(args, '--share');
  if (share === undefined) return { part };
  const number = /^\d+$/.test(share) ? Number(share) : NaN;
  if (part !== 'browser' || !(number >= 1 && number <= browserShareCount)) {
    throw new Error(
      `pnpm smoke --share goes with --part browser and takes 1 to ${String(browserShareCount)}, not ${share}`,
    );
  }
  return { part, share: number };
}

/** The spec files of the browser tests, in file order. */
export const browserTestFiles = (): string[] =>
  readdirSync(new URL('../apps/web/browser-tests/', import.meta.url))
    .filter((name) => name.endsWith('.spec.ts'))
    .sort();

/** The spec files of share `share` (from 1) out of `files`; throws when a share's start is missing. */
export function shareFiles(files: readonly string[], share: number): string[] {
  const at = browserShareStarts.map((start) => {
    const index = files.indexOf(start);
    if (index === -1) throw new Error(`no browser test file ${start} starts a share`);
    return index;
  });
  return files.slice(at[share - 2] ?? 0, at[share - 1] ?? files.length);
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
