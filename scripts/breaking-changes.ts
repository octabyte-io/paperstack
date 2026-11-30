// `pnpm breaking-changes`: the release check that nothing released breaks, run on a laptop and in the release
// workflow (right after `pnpm check`, before the images). Each check compares a committed file of the last
// `v*` release (read from git) with the working tree's, judging the lines of the root allowed-breaks file by
// its major-number rule (allowed-breaks.ts) against this release's version (the root `package.json`'s):
//
// - The public API file's `paths`, using oasdiff from its official Docker image at a pinned version, so the
//   result is the same everywhere. Breaking changes fail unless the allowed-breaks file lists them;
//   warnings are only printed. What counts as breaking is oasdiff's own list, adjusted to the ADR on
//   breaking `/api/v1` changes by oasdiff-levels.txt next to this script (for example a new response enum
//   value or error code is a warning, and a renamed operation id is an error). The events listed under
//   `webhooks` are left out, as the next check judges them, and so are the operations marked `x-experimental`,
//   on both sides (oasdiff-input.ts).
// - The event catalogue file, with our own checker (event-breaks.ts, see the ADR on released event shapes).
// - The plugin manifest's JSON Schema, with our own "accepts less" checker (manifest-breaks.ts, see the ADR on
//   SDK and manifest breaks).
// - The Plugin SDK's and api client's API Extractor reports, one per public entry, with our own checker
//   (report-breaks.ts, same ADR): a removed or changed declaration line fails.
// - The Developer guide's "New PaperStack versions" page, with our own check (versions-page.ts): each allowed
//   break and each deprecated part needs its line there, so it reaches plugin developers.
//
// `--without-docker` runs only the comparisons that need no Docker (the event catalogue, the manifest schema
// and the API reports), as `pnpm check` does, so a break fails the day it is made; oasdiff and the New
// PaperStack versions page stay release-only, so the page line is written once the release's changes are known.
//
// Every check always runs, so one run shows every break, and the command fails once at the end. When there
// is no earlier release, or it lacks a check's file, that check skips with a notice and this release becomes
// its baseline.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { allowedBreaksFile, judgeAllowedBreaks, readAllowedBreaksFile } from './allowed-breaks.ts';
import { eventCatalogueKeepsReleasedShapes } from './event-breaks.ts';
import { type Findings, reportFindings } from './findings.ts';
import { manifestSchemaAcceptsReleasedManifests } from './manifest-breaks.ts';
import { comparedPart } from './oasdiff-input.ts';
import { apiReportsKeepReleasedDeclarations } from './report-breaks.ts';
import { git, publicOpenApiPath as publicFile, releasedFile, thisReleaseVersion } from './repo.ts';
import { parseVersion, type Version } from './version.ts';
import { versionsPageNamesEveryChange } from './versions-page.ts';

const oasdiffImage =
  'tufin/oasdiff:v1.33.0@sha256:6263a96dd2ef0726c54e21fea9b8e1607eac4841add0079324b424c1f52b819c';
const levelsFile = fileURLToPath(new URL('oasdiff-levels.txt', import.meta.url));
const promise = '/api/v1';

function say(message: string): void {
  console.log(`pnpm breaking-changes: ${message}`);
}

function complain(message: string): void {
  console.error(`pnpm breaking-changes: ${message}`);
}

/** One change as oasdiff's JSON output lists it; `level` 3 is an error, 2 a warning. */
interface OasdiffChange {
  text: string;
  level: number;
  operation: string;
  path: string;
}

/** Whether a line of the allowed-breaks file is in oasdiff's ignore format: the method and path first. */
const isOasdiffLine = (line: string) =>
  /^(GET|PUT|POST|DELETE|OPTIONS|HEAD|PATCH|TRACE) \//.test(line);

/** Runs oasdiff on the files in `work`, answering its changes, or `undefined` after complaining it failed. */
function runOasdiff(work: string, tag: string): OasdiffChange[] | undefined {
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--volume',
      `${work}:/specs:ro`,
      '--workdir',
      '/specs',
      oasdiffImage,
      'breaking',
      `${tag}/openapi.public.json`,
      'this-release/openapi.public.json',
      '--severity-levels',
      'levels.txt',
      '--err-ignore',
      'allowed-breaks.txt',
      '--format',
      'json',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  );
  if (result.error !== undefined) {
    complain(`could not run Docker (${result.error.message})`);
    return undefined;
  }
  if (result.status !== 0) {
    complain(`oasdiff failed (exit code ${String(result.status)})`);
    return undefined;
  }
  const output = result.stdout.trim();
  return output === '' ? [] : (JSON.parse(output) as OasdiffChange[]);
}

/** Whether the public API file keeps every `/api/v1` promise of the last release (true when it can't tell). */
function publicApiKeepsReleasedPaths(current: Version): boolean {
  const baseline = releasedFile(publicFile, say);
  if (baseline === undefined) return true;
  const { tag, text } = baseline;
  const lines = judgeAllowedBreaks(
    readAllowedBreaksFile(),
    { compared: parseVersion(tag), current },
    promise,
    isOasdiffLine,
  );

  // oasdiff reads every file from one folder mounted into its container; the folder names show up in its output.
  const work = mkdtempSync(join(tmpdir(), 'paperstack-breaking-'));
  try {
    mkdirSync(join(work, tag));
    mkdirSync(join(work, 'this-release'));
    writeFileSync(join(work, tag, 'openapi.public.json'), comparedPart(text));
    writeFileSync(
      join(work, 'this-release', 'openapi.public.json'),
      comparedPart(readFileSync(publicFile, 'utf8')),
    );
    copyFileSync(levelsFile, join(work, 'levels.txt'));
    // Only the lines the major-number rule accepts may excuse a break.
    writeFileSync(
      join(work, 'allowed-breaks.txt'),
      lines.accepted.map((line) => `${line.text}\n`).join(''),
    );

    say(`comparing ${publicFile} with ${tag}'s`);
    const changes = runOasdiff(work, tag);
    if (changes === undefined) return false;
    const place = (change: OasdiffChange) => `${change.operation} ${change.path}`;
    const findings: Findings = {
      breaks: [
        ...lines.refused,
        ...changes
          .filter((change) => change.level >= 3)
          .map((change) => ({
            promise,
            place: place(change),
            change: change.text,
            todo: `Undo the breaking /api/v1 changes. A line with a reason in ${allowedBreaksFile} excuses a break only in a release that raises the major.`,
          })),
      ],
      warnings: changes
        .filter((change) => change.level < 3)
        .map((change) => `${promise}: ${place(change)}: ${change.text}`),
      notes: [],
    };
    const kept = reportFindings(findings, say, complain);
    if (kept) say(`no breaking /api/v1 changes since ${tag} beyond those in ${allowedBreaksFile}.`);
    return kept;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

process.chdir(git('rev-parse', '--show-toplevel'));
const withDocker = !process.argv.includes('--without-docker');
const current = thisReleaseVersion();
// Every check always runs, so one run shows every break.
const kept = [
  withDocker ? publicApiKeepsReleasedPaths(current) : true,
  eventCatalogueKeepsReleasedShapes(current, say, complain),
  manifestSchemaAcceptsReleasedManifests(current, say, complain),
  apiReportsKeepReleasedDeclarations(current, say, complain),
  withDocker ? versionsPageNamesEveryChange(say, complain) : true,
];
if (kept.includes(false)) process.exitCode = 1;
