// What several root scripts share: running git, where the public API, event catalogue, manifest schema and API report files live, this
// release's version, which earlier release the breaking-change checks compare them with, and how a check compares
// one file with that release's copy.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

import { type ComparisonInput, readAllowedBreaksFile } from './allowed-breaks.ts';
import { type Findings, reportFindings } from './findings.ts';
import { compareVersions, parseVersion, type Version, versionTags } from './version.ts';

/** Runs git in the current folder and answers its trimmed output; throws when git fails. */
export function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** The public OpenAPI file, as a path from the repo root (as git names it). */
export const publicOpenApiPath = 'apps/api/openapi.public.json';

/** The public OpenAPI file, wherever a script is run from. */
export const publicOpenApiFile = new URL(`../${publicOpenApiPath}`, import.meta.url);

/** The event catalogue file, as a path from the repo root (as git names it). */
export const eventCataloguePath = 'apps/api/event-catalogue.json';

/** The plugin manifest's JSON Schema, as a path from the repo root (as git names it). */
export const manifestSchemaPath = 'packages/plugin-sdk/manifest.schema.json';

/** The folders of the committed API Extractor reports, one report per public entry, as paths from the repo root. */
export const apiReportFolders = [
  'packages/plugin-sdk/api-reports',
  'packages/api-client/api-reports',
];

/**
 * This release's version: the root `package.json`'s, read from the folder the script runs in (the repo root).
 * `pnpm release` sets it in the release commit; between releases it is still the last release's.
 */
export function thisReleaseVersion(): Version {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version?: unknown };
  return parseVersion(typeof version === 'string' ? version : '');
}

/**
 * The highest `v*` release tag behind this commit, to compare `path` with. A tag on this very commit is left
 * out while the working tree's `path` is the committed one: that tag is the release being checked (as in the
 * release workflow).
 */
export function lastReleaseTag(path: string): string | undefined {
  const unchanged = spawnSync('git', ['diff', '--quiet', 'HEAD', '--', path]).status === 0;
  const own = new Set(
    unchanged ? git('tag', '--list', 'v*', '--points-at', 'HEAD').split('\n') : [],
  );
  const released = git('tag', '--list', 'v*', '--merged', 'HEAD')
    .split('\n')
    .filter((tag) => !own.has(tag));
  const [last] = versionTags(released).sort((a, b) => compareVersions(b, a));
  return last && `v${last.text}`;
}

/**
 * `path` as committed at the last release, to compare this release's with. When there is no earlier release, or
 * it has no such file, it answers `undefined` after telling `say` so: this release becomes the baseline.
 */
export function releasedFile(
  path: string,
  say: (message: string) => void,
): { tag: string; text: string } | undefined {
  const tag = lastReleaseTag(path);
  if (tag === undefined) {
    say(noReleaseToCompare(path));
    return undefined;
  }
  try {
    return { tag, text: git('show', `${tag}:${path}`) };
  } catch {
    say(nothingReleasedToCompare(tag, path));
    return undefined;
  }
}

/** What a check says when no `v*` release comes before `path`'s: this release becomes the baseline. */
export const noReleaseToCompare = (path: string) =>
  `no earlier v* release to compare ${path} with, so this release becomes the baseline.`;

/** What a check says when release `tag` has no `path`: this release becomes the baseline. */
export const nothingReleasedToCompare = (tag: string, path: string) =>
  `${tag} has no ${path} to compare with, so this release becomes the baseline.`;

/** A check of one file PaperStack promises (`path`) against the last release's copy. */
export interface ReleasedFileCheck {
  readonly path: string;
  /** The promise it keeps, such as `Events`. */
  readonly promise: string;
  /** What to do when this release has no `path`, such as the command that writes it. */
  readonly writeIt: string;
  readonly compare: (input: ComparisonInput) => Findings;
  /** What it says when nothing broke since release `tag`. */
  readonly kept: (tag: string) => string;
}

/**
 * Whether this release (`current`) keeps what the last release's copy of `check.path` promised, telling `say`
 * its progress and warnings and `complain` each break. True when there is nothing to compare with.
 */
export function releasedFileKept(
  check: ReleasedFileCheck,
  current: Version,
  say: (message: string) => void,
  complain: (message: string) => void,
): boolean {
  const baseline = releasedFile(check.path, say);
  if (baseline === undefined) return true;
  const { tag, text } = baseline;

  if (!existsSync(check.path)) {
    complain(`${check.promise}: ${check.path}: in ${tag} but missing from this release`);
    complain(check.writeIt);
    return false;
  }
  say(`comparing ${check.path} with ${tag}'s`);
  const findings = check.compare({
    released: text,
    current: readFileSync(check.path, 'utf8'),
    allowedBreaks: readAllowedBreaksFile(),
    versions: { compared: parseVersion(tag), current },
  });
  const kept = reportFindings(findings, say, complain);
  if (kept) say(check.kept(tag));
  return kept;
}
