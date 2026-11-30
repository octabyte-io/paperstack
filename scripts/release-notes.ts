// The draft notes `pnpm release` puts on the GitHub Release: empty What's new / Fixes sections, the three
// compatibility headings (ADR 0143: the changes that may break plugins or scripts, one line per real break or
// security fix recorded in the allowed-breaks file, then Deprecated and Experimental changes for the maintainer
// to fill), how a new install starts from the attached files (`env.example`, saved as `.env`: GitHub renames a
// release file whose name starts with a dot), the upgrade steps taken from the Server guide's Upgrading page,
// and the commits since the previous release for the maintainer to tidy into them. Also the Upgrading page
// change each release makes: Next release becomes the version's own section.
import { posix } from 'node:path';

import { repoFilesAt } from '../apps/web/src/guide-link.ts';
import { compareVersions, type Version, versionTags } from './version.ts';

export interface Commit {
  readonly sha: string;
  readonly subject: string;
}

/** The highest `vX.Y.Z` tag below `released`; undefined when there is none (the first release). */
export function previousTag(gitTags: readonly string[], released: Version): string | undefined {
  let best: Version | undefined;
  for (const candidate of versionTags(gitTags)) {
    if (
      compareVersions(candidate, released) < 0 &&
      (best === undefined || compareVersions(candidate, best) > 0)
    ) {
      best = candidate;
    }
  }
  return best && `v${best.text}`;
}

/**
 * The Server guide's Upgrading page. Its "Extra steps by version" part holds each version's upgrade steps (hand
 * steps beyond the usual upgrade), newest first, under a `### <version>` heading; the steps of the coming
 * release are bullets under `### Next release`, below a comment saying how to add one.
 */
export const upgradingPage = 'docs/guide/server/upgrading.md';

/** The Server guide's Install page, which a new install follows. */
const installPage = 'docs/guide/server/install.md';

const nextReleaseHeading = '### Next release';
const nothingToDo = 'Nothing to do by hand.';

/** Where the repo's file `path` is read for `version`: on GitHub at its release tag (ADR 0128). */
const atTag = (version: string, path: string): string => `${repoFilesAt}v${version}/${path}`;

/**
 * The Upgrading page as `pnpm release <version>` leaves it, and the version's upgrade steps (one Markdown
 * bullet each, as written on the page): the bullets under Next release move under a new `### <version>`
 * heading ("Nothing to do by hand." when there are none), and a fresh empty Next release with the same
 * how-to comment goes above it. Throws when the page has no Next release heading.
 */
export function releaseUpgradingPage(
  page: string,
  version: string,
): { page: string; steps: string[] } {
  const lines = page.split('\n');
  const start = lines.indexOf(nextReleaseHeading);
  if (start === -1) throw new Error(`${upgradingPage} has no "${nextReleaseHeading}" heading`);
  const comment: string[] = [];
  const body: string[] = [];
  let end = start + 1;
  let inComment = false;
  for (; end < lines.length; end++) {
    const line = lines[end] ?? '';
    if (!inComment && line.startsWith('#')) break;
    if (line.trimStart().startsWith('<!--')) inComment = true;
    (inComment ? comment : body).push(line);
    if (inComment && line.includes('-->')) inComment = false;
  }
  // One step per bullet, with its continuation lines.
  const steps: string[][] = [];
  for (const line of body) {
    if (line.startsWith('- ')) steps.push([line]);
    else if (line.trim() !== '') steps.at(-1)?.push(line);
  }
  const released = [
    ...lines.slice(0, start),
    nextReleaseHeading,
    '',
    ...(comment.length === 0 ? [] : [...comment, '']),
    `### ${version}`,
    '',
    ...(steps.length === 0 ? [nothingToDo] : steps.flat()),
    '',
    ...lines.slice(end),
  ];
  return { page: released.join('\n'), steps: steps.map((step) => step.join('\n')) };
}

/** `step` with its links, relative to the Upgrading page, pointing at the guide at `version`'s tag. */
function linkedAtTag(step: string, version: string): string {
  return step.replace(/\]\(([^)\s]+)\)/g, (link, target: string) => {
    if (/^[a-z][a-z\d+.-]*:/i.test(target) || target.startsWith('/')) return link;
    const path = target.startsWith('#')
      ? `${upgradingPage}${target}`
      : posix.join(posix.dirname(upgradingPage), target);
    return `](${atTag(version, path)})`;
  });
}

export function draftNotes(release: {
  version: string;
  previousTag: string | undefined;
  commits: readonly Commit[];
  /** The changes this release makes on purpose that may break plugins or scripts, from the allowed-breaks file. */
  apiBreaks: readonly string[];
  /** This release's upgrade steps, one Markdown bullet each, as written on the Upgrading page. */
  upgradeSteps: readonly string[];
}): string {
  const { version, upgradeSteps } = release;
  const upgrading = atTag(version, upgradingPage);
  return [
    "## What's new",
    '',
    "<!-- Tidy the commits listed below into What's new, Fixes and Upgrade steps, then delete that list. -->",
    '',
    '## Fixes',
    '',
    '## Changes that may break plugins or scripts',
    '',
    ...(release.apiBreaks.length === 0 ? ['None.'] : release.apiBreaks.map((line) => `- ${line}`)),
    '',
    '## Deprecated',
    '',
    '<!-- Fill in each part deprecated in this release and what to use instead, or write "None.". -->',
    '',
    '## Experimental changes',
    '',
    '<!-- Fill in the changes to experimental parts (they may change in any release), or write "None.". -->',
    '',
    '## Install',
    '',
    `New install: download \`compose.yaml\` and \`env.example\` below into a new folder, save \`env.example\` as \`.env\`, then follow [Install](${atTag(version, installPage)}).`,
    '',
    '## Upgrade steps',
    '',
    `Take a backup first, then upgrade as usual: see [Upgrading](${upgrading}).`,
    '',
    ...(upgradeSteps.length === 0
      ? [`Nothing to do by hand for ${version}.`]
      : [`For ${version}:`, '', ...upgradeSteps.map((step) => linkedAtTag(step, version))]),
    '',
    `Skipping versions? Also do the steps of every version in between, oldest first: [Extra steps by version](${upgrading}#extra-steps-by-version).`,
    '',
    release.previousTag === undefined
      ? '## All commits'
      : `## Commits since ${release.previousTag}`,
    '',
    ...release.commits.map((commit) => `- ${commit.subject} (${commit.sha})`),
    '',
  ].join('\n');
}
