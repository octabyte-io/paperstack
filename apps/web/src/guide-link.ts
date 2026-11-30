import packageJson from '../package.json' with { type: 'json' };

/**
 * The public repository's address on GitHub. The one place the root scripts and the web app write
 * it (the api, which can't import the web app, has its own in `apps/api/src/issues-page.ts`), so
 * moving the repository changes only these two lines.
 */
export const repoAddress = 'https://github.com/octabyte-io/paperstack';

/**
 * The address of the repo's files on GitHub at a git ref, such as `v1.2.0` (the release tag). The
 * repo's docs checks (`scripts/docs/release-tag-links.ts`) and `pnpm release` read it too.
 */
export const repoFilesAt = `${repoAddress}/blob/`;

/**
 * The guides' base address for a PaperStack version: its `docs/guide/` folder on GitHub at that
 * version's release tag. The one place every guide link in the app comes from, so moving the guides
 * to a website later changes only this line.
 */
const guideBase = (version: string) => `${repoFilesAt}v${version}/docs/guide/`;

/**
 * The address of a guide page for a PaperStack version, such as `user/search.md`, optionally at one
 * of its headings by the heading's GitHub slug (`search-keys` for "Search keys").
 */
export function guideAddress(version: string, page: string, heading?: string): string {
  return `${guideBase(version)}${page}${heading === undefined ? '' : `#${heading}`}`;
}

/** The address of a guide page (and heading) for the version of PaperStack that is running. */
export function guideLink(page: string, heading?: string): string {
  return guideAddress(packageJson.version, page, heading);
}

/** The User guide's start page, for the running version. */
export const userGuideStart = guideLink('user/README.md');
