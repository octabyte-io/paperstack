// The parts of `pnpm upgrade-check` (scripts/upgrade-check.ts) that decide without Docker: its options, which
// earlier release it starts from, and what differs between the snapshot taken before the switch and after.
import { isDeepStrictEqual } from 'node:util';

import { literal } from './regexp-literal.ts';
import { compareVersions, parseVersion, type Version, versionTags } from './version.ts';

/** A GitHub Release, the parts the check reads. */
export interface Release {
  /** Its git tag, such as `v1.2.0`. */
  tag: string;
  /** A draft is not published: nobody can install it. */
  draft: boolean;
}

const usage = 'Usage: pnpm upgrade-check [--no-build] [--from <version>]';

/** What `pnpm upgrade-check` was asked: build today's images (unless `--no-build`), and start from `--from`. */
export function upgradeCheckOptions(args: readonly string[]): {
  build: boolean;
  from: Version | undefined;
} {
  let build = true;
  let from: Version | undefined;
  for (let at = 0; at < args.length; at++) {
    const arg = args[at];
    if (arg === '--no-build') {
      build = false;
    } else if (arg === '--from' && args[at + 1] !== undefined) {
      at++;
      from = parseVersion(args[at] ?? '');
    } else {
      throw new Error(usage);
    }
  }
  return { build, from };
}

/**
 * The release the check starts from: `from` when asked (it must be published and older than `own`), else the
 * highest published release lower than `own`, the one being released, by the image tags' version logic.
 * `undefined` when there is none: the check is skipped.
 */
export function startingRelease(
  releases: readonly Release[],
  own: Version,
  from?: Version,
): Version | undefined {
  const versions = versionTags(releases.filter(({ draft }) => !draft).map(({ tag }) => tag));
  if (from !== undefined) {
    if (!versions.some((version) => compareVersions(version, from) === 0)) {
      throw new Error(`There is no published PaperStack ${from.text} release to start from`);
    }
    if (compareVersions(from, own) >= 0) {
      throw new Error(
        `PaperStack ${from.text} is not older than this one (${own.text}), so there is no upgrade from it`,
      );
    }
    return from;
  }
  const [previous] = versions
    .filter((version) => compareVersions(version, own) < 0)
    .sort((a, b) => compareVersions(b, a));
  return previous;
}

const shown = (value: unknown) => (value === undefined ? 'missing' : JSON.stringify(value));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Every value that differs between the snapshot `before` the switch and `after` it, one line each: where it
 * is, then both values ("missing" where a side has none). Empty when they match exactly.
 */
export function snapshotDifferences(before: unknown, after: unknown, at = ''): string[] {
  if (isDeepStrictEqual(before, after)) return [];
  if (Array.isArray(before) && Array.isArray(after)) {
    const length = Math.max(before.length, after.length);
    return Array.from({ length }, (_, index) =>
      snapshotDifferences(before[index], after[index], `${at}[${String(index)}]`),
    ).flat();
  }
  if (isRecord(before) && isRecord(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    return keys.flatMap((key) =>
      snapshotDifferences(before[key], after[key], at === '' ? key : `${at}.${key}`),
    );
  }
  return [`${at}: before ${shown(before)}, after ${shown(after)}`];
}

/**
 * What is wrong with the api's log `log` after the switch to PaperStack `own`, one line each; empty when it is
 * right. With `steps` core migrations pending, it must say it upgraded the database in that many steps and that
 * it finished (ADR 0139's progress lines); with none pending it must not say so.
 */
export function upgradeLogProblems(log: string, own: string, steps: number): string[] {
  const started = (count: string) =>
    new RegExp(
      `Upgrading the database from (?:PaperStack \\S+|your previous PaperStack) to PaperStack ${literal(own)} \\(${count} steps?\\)`,
    );
  const ended = new RegExp(`Upgraded the database to PaperStack ${literal(own)} in `);
  if (steps === 0) {
    return started('\\d+').test(log) || ended.test(log)
      ? ['The api log says it upgraded the database, yet no step was pending']
      : [];
  }
  const stepsText = steps === 1 ? '1 step' : `${String(steps)} steps`;
  return [
    ...(started(String(steps)).test(log)
      ? []
      : [`The api log has no "Upgrading the database … to PaperStack ${own} (${stepsText})" line`]),
    ...(ended.test(log)
      ? []
      : [`The api log has no "Upgraded the database to PaperStack ${own} in …" line`]),
  ];
}
