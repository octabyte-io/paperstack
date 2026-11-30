// `pnpm release <version> [--dry-run]`: sets <version> in every package.json, as the version and `paperstack`
// range of each official plugin built into the api image (AI, OCR) and the least version of each built-in
// plugin it needs (AI's OCR), in both PaperStack image pins of compose.yaml and in the npm
// packages' README and API docs links to the guides at the release tag, turns Next release on the Server
// guide's Upgrading page into <version>'s section (with a fresh empty Next release above it), commits that to
// main, tags it vX.Y.Z, pushes both, and creates a draft GitHub Release (via `gh`) with notes drafted from the
// commits since the previous release, the recorded API breaks and the version's upgrade steps. The
// maintainer tidies the notes and publishes the release, which starts the release workflow (check, breaking
// changes, build, smoke, push the images, then publish the api client and the Plugin SDK to npm). Maintainer steps, including the
// one-time npm setup: docs/releasing.md.
// <version> is `x.y.z` or a release candidate `x.y.z-rc.N` (a prerelease): a prerelease is drafted as a GitHub
// prerelease, its images get only their exact tag and its npm packages go under the `next` dist-tag
// (scripts/image-tags.ts); its notes, like a release's, list the commits since the last release and Next release's
// upgrade steps, but it leaves the Upgrading page as it is.
// `--dry-run` prints what would change and the drafted notes, and touches nothing.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { allowedBreaks, readAllowedBreaksFile } from './allowed-breaks.ts';
import {
  builtInPluginFolders,
  builtInPluginNames,
  setBuiltInNeeds,
  setImageVersions,
  setPackageVersion,
  setPaperstackRange,
} from './bump-version.ts';
import { releaseTagLinkFiles, setGuideLinkVersion } from './docs/release-tag-links.ts';
import { draftNotes, previousTag, releaseUpgradingPage, upgradingPage } from './release-notes.ts';
import { git } from './repo.ts';
import { isPrerelease, parseVersion, type Version } from './version.ts';

function fail(message: string): never {
  console.error(`pnpm release: ${message}`);
  process.exit(1);
}

/** The root package.json plus one per workspace package (the `apps/*` and `packages/*` folders). */
function packageFiles(root: string): string[] {
  const workspaces = ['apps', 'packages'].flatMap((folder) =>
    existsSync(join(root, folder))
      ? readdirSync(join(root, folder)).map((name) => `${folder}/${name}/package.json`)
      : [],
  );
  return ['package.json', ...workspaces.filter((path) => existsSync(join(root, path)))];
}

/** The lines `after` changes in `before`, marked `-` and `+`, leaving out the unchanged start and end. */
function changedLines(before: string, after: string): string {
  const old = before.split('\n');
  const next = after.split('\n');
  let start = 0;
  while (start < old.length && old[start] === next[start]) start++;
  let end = 0;
  while (
    end < old.length - start &&
    end < next.length - start &&
    old[old.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end++;
  }
  return [
    ...old.slice(start, old.length - end).map((line) => `-${line}`),
    ...next.slice(start, next.length - end).map((line) => `+${line}`),
  ].join('\n');
}

function checkCanRelease(tag: string): void {
  if (git('branch', '--show-current') !== 'main')
    fail('releases are made from main; switch to it first');
  if (git('status', '--porcelain') !== '')
    fail('there are uncommitted changes; commit or stash them first');
  git('fetch', '--quiet', '--tags', 'origin', 'main');
  if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) {
    fail('main is not the same as origin/main; pull or push first');
  }
  if (git('tag', '--list', tag) !== '') fail(`the tag ${tag} already exists`);
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const [versionArg] = args.filter((arg) => arg !== '--dry-run');
if (versionArg === undefined)
  fail('Usage: pnpm release <version> [--dry-run]   (for example 0.1.0, or 1.0.0-rc.1)');

let released: Version;
try {
  released = parseVersion(versionArg);
} catch (error) {
  fail((error as Error).message);
}
const version = released.text;
const tag = `v${version}`;
const root = git('rev-parse', '--show-toplevel');
process.chdir(root);
checkCanRelease(tag);

const edits = new Map<string, string>();
for (const path of packageFiles(root)) {
  edits.set(path, setPackageVersion(readFileSync(path, 'utf8'), version));
}
for (const folder of builtInPluginFolders) {
  const packageJson = `${folder}/package.json`;
  edits.set(packageJson, setPackageVersion(readFileSync(packageJson, 'utf8'), version));
  const manifest = `${folder}/manifest.json`;
  const bumped = setPackageVersion(readFileSync(manifest, 'utf8'), version);
  const ranged = setPaperstackRange(bumped, version);
  edits.set(manifest, setBuiltInNeeds(ranged, version, builtInPluginNames));
}
edits.set('compose.yaml', setImageVersions(readFileSync('compose.yaml', 'utf8'), version));
for (const file of releaseTagLinkFiles(root)) {
  edits.set(file, setGuideLinkVersion(readFileSync(file, 'utf8'), version));
}
// A release candidate copies Next release's steps into its notes but leaves the page as it is, so the final
// release still finds them there.
const upgradingBefore = readFileSync(upgradingPage, 'utf8');
const renamesNextRelease = !isPrerelease(released);
let upgrading: ReturnType<typeof releaseUpgradingPage>;
try {
  upgrading = releaseUpgradingPage(upgradingBefore, version);
} catch (error) {
  fail((error as Error).message);
}
const changed = [...edits].filter(([path, text]) => readFileSync(path, 'utf8') !== text);
if (changed.length === 0) fail(`everything is already at ${version}`);

const since = previousTag(git('tag', '--list', 'v*').split('\n'), released);
const commits = git(
  'log',
  '--no-merges',
  '--format=%h%x09%s',
  since === undefined ? 'HEAD' : `${since}..HEAD`,
)
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [sha = '', ...subject] = line.split('\t');
    return { sha, subject: subject.join('\t') };
  });
const apiBreaks = allowedBreaks(readAllowedBreaksFile());
const notes = draftNotes({
  version,
  previousTag: since,
  commits,
  apiBreaks,
  upgradeSteps: upgrading.steps,
});

console.log(`Release ${tag}${dryRun ? ' (dry run: nothing is changed)' : ''}`);
console.log(`Sets ${version} in:\n${changed.map(([path]) => `  ${path}`).join('\n')}`);
if (renamesNextRelease) {
  console.log(
    `\nRenames Next release to ${version} in ${upgradingPage}:\n${changedLines(upgradingBefore, upgrading.page)}`,
  );
}
console.log(`\nDrafted notes:\n\n${notes}`);
if (dryRun) {
  console.log(
    `Would commit "Release ${tag}", tag ${tag}, push main and ${tag}, and create a draft GitHub Release.`,
  );
  process.exit(0);
}

try {
  execFileSync('gh', ['auth', 'status'], { stdio: 'ignore' });
} catch {
  fail('gh is not signed in; run `gh auth login` first');
}
for (const [path, text] of changed) writeFileSync(path, text);
if (renamesNextRelease) writeFileSync(upgradingPage, upgrading.page);
git('add', '--', upgradingPage, ...changed.map(([path]) => path));
git('commit', '--quiet', '--message', `Release ${tag}`);
git('tag', '--annotate', tag, '--message', `PaperStack ${version}`);
// One atomic push: either main and the tag both land, or neither does. The pre-push hook runs `pnpm check`.
// If the push fails, the release commit and tag are undone so the next attempt starts clean.
try {
  execFileSync('git', ['push', '--atomic', 'origin', 'main', tag], { stdio: 'inherit' });
} catch {
  git('tag', '--delete', tag);
  git('reset', '--quiet', '--hard', 'HEAD~1');
  fail(`pushing failed, so nothing was released; the release commit and ${tag} were undone`);
}
execFileSync(
  'gh',
  [
    'release',
    'create',
    tag,
    '--verify-tag',
    '--draft',
    ...(isPrerelease(released) ? ['--prerelease'] : []),
    '--title',
    tag,
    '--notes-file',
    '-',
  ],
  {
    input: notes,
    stdio: ['pipe', 'inherit', 'inherit'],
  },
);
console.log(
  `\nDraft release ${tag} created. Tidy its notes on GitHub and publish it: publishing runs the release workflow.`,
);
