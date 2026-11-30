// The npm packages' READMEs and the API docs link to the guides on GitHub at the release tag of
// the version they ship in (ADR 0128), since both are read far from the repo. Each such link must
// name this version's tag, which `pnpm release` moves (bump-version.ts), and a guide page the repo
// has.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoFilesAt } from '../../apps/web/src/guide-link.ts';
import { literal } from '../regexp-literal.ts';
import { guidesFolder } from './guides.ts';
import { markdownPages, problemAt } from './markdown.ts';

/** The start of a guide link at a release tag, up to the tag: `https://github.com/…/blob/v`. */
const atTag = literal(`${repoFilesAt}v`);
const inGuides = literal(`/${guidesFolder}/`);

/** A guide link at a release tag, such as `…/blob/v1.2.0/docs/guide/developer/events.md`. */
const guideLinkAtTag = new RegExp(`${atTag}(\\d[^/]*)${inGuides}([^)#\\s]+)`, 'gu');

/** The READMEs of the npm packages: one per folder in `packages/`, where there is one. */
function packageReadmes(root: string): string[] {
  if (!existsSync(join(root, 'packages'))) return [];
  return readdirSync(join(root, 'packages'))
    .map((name) => `packages/${name}/README.md`)
    .filter((page) => existsSync(join(root, page)))
    .sort();
}

/** Where the API docs' guide sections are written, and the OpenAPI files that hold them. */
const apiGuideFolder = 'apps/api/src/openapi/guide';
const openApiFiles = ['apps/api/openapi.json', 'apps/api/openapi.public.json'];

/**
 * Every file whose guide links follow the release tag: the npm packages' READMEs, the API docs'
 * guide sections and the generated OpenAPI files that carry them (so moving the tag in both keeps
 * them equal, as `pnpm api:types:check` wants).
 */
export function releaseTagLinkFiles(root: string): string[] {
  return [
    ...packageReadmes(root),
    ...markdownPages(root, apiGuideFolder),
    ...openApiFiles.filter((file) => existsSync(join(root, file))),
  ];
}

/**
 * What is wrong with the release-tag guide links of `page`, each as `<page>:<line>: <problem>`:
 * a link at another version's tag than `version`, or to a guide page the repo doesn't have.
 */
export function releaseTagLinkProblems(root: string, page: string, version: string): string[] {
  return readFileSync(join(root, page), 'utf8')
    .split('\n')
    .flatMap((line, index) =>
      [...line.matchAll(guideLinkAtTag)].flatMap(([, tag = '', path = '']) => [
        ...(tag === version
          ? []
          : [problemAt(page, index + 1, `links to v${tag}, not this version's tag v${version}`)]),
        ...(existsSync(join(root, guidesFolder, path))
          ? []
          : [problemAt(page, index + 1, `links to ${guidesFolder}/${path}, which doesn't exist`)]),
      ]),
    );
}

/** `text` with every release-tag guide link moved to `version`'s tag. */
export function setGuideLinkVersion(text: string, version: string): string {
  return text.replaceAll(new RegExp(`(${atTag})\\d[^/]*(${inGuides})`, 'gu'), `$1${version}$2`);
}
