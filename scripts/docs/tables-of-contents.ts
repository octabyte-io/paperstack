// Each guide folder's README.md is its table of contents: it lists every page in the folder, numbered in
// reading order, and ends with one unnumbered line linking the shared Licensing page. It links nowhere else.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { guidesFolder } from './guides.ts';
import { linkTargets, markdownPages, problemAt } from './markdown.ts';

const licensingLink = '../licensing.md';

/** The guide folders under docs/guide, as repo paths, such as `docs/guide/user`. */
export function guideFolders(root: string): string[] {
  return readdirSync(join(root, guidesFolder), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${guidesFolder}/${entry.name}`)
    .sort();
}

/** Whether a link leads to a page in the same folder, such as `install.md` or `search.md#search-keys`. */
function isPageLink(target: string): boolean {
  return /^[\w.-]+\.md(#.*)?$/.test(target) && !target.startsWith('.');
}

/**
 * What is wrong with a guide folder's table of contents, each as `<page>:<line>: <problem>`, in the
 * order a reader meets them. `folder` is a repo path such as `docs/guide/user`.
 */
export function tableOfContentsProblems(root: string, folder: string): string[] {
  const contents = `${folder}/README.md`;
  const lines = readFileSync(join(root, contents), 'utf8').trimEnd().split('\n');
  const problems: string[] = [];
  const listed = new Set<string>();
  let lastNumber = 0;
  let licensingLine = 0;

  lines.forEach((line, index) => {
    const say = (problem: string) => problems.push(problemAt(contents, index + 1, problem));
    const number = /^\s*(\d+)\.\s/.exec(line)?.[1];
    if (number !== undefined) {
      if (Number(number) !== lastNumber + 1) {
        say(`numbered ${number}, but should be ${String(lastNumber + 1)}`);
      }
      lastNumber = Number(number);
      if (licensingLine > 0) say('comes after the Licensing line, which must be last');
    }
    for (const target of linkTargets(line)) {
      if (target === licensingLink) {
        if (licensingLine > 0) say('a second Licensing line; there must be one');
        else if (number !== undefined) say('the Licensing line must not be numbered');
        licensingLine = index + 1;
      } else if (!isPageLink(target)) {
        say(`links outside the guide to ${target}; only the Licensing line may`);
      } else {
        const page = target.replace(/#.*$/, '');
        listed.add(page);
        if (!existsSync(join(root, folder, page))) say(`lists ${page}, which doesn't exist`);
      }
    }
  });

  if (licensingLine === 0) {
    problems.push(
      problemAt(
        contents,
        lines.length,
        `ends without the Licensing line, [Licensing](${licensingLink})`,
      ),
    );
  }
  for (const page of markdownPages(root, folder)) {
    const file = basename(page);
    if (file !== 'README.md' && !listed.has(file)) {
      problems.push(problemAt(page, 1, 'not listed in the table of contents (README.md)'));
    }
  }
  return problems;
}
