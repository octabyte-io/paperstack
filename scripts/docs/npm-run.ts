// Every `npm run …` the Developer guide tells Maya to type runs a script her scaffolded plugin
// project really has: one in the plugin template's package.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { developerGuide } from './guides.ts';
import { markdownPages, problemAt } from './markdown.ts';

const templatePackage = 'packages/create-paperstack-plugin/template/package.json';

/**
 * What is wrong with the Developer guide's `npm run` lines, each as `<page>:<line>: <problem>`:
 * every script they name that the plugin template lacks.
 */
export function npmRunProblems(root: string): string[] {
  const { scripts = {} } = JSON.parse(readFileSync(join(root, templatePackage), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  const known = Object.keys(scripts);
  return markdownPages(root, developerGuide).flatMap((page) =>
    readFileSync(join(root, page), 'utf8')
      .split('\n')
      .flatMap((line, index) =>
        [...line.matchAll(/\bnpm run ([\w:.-]+)/gu)]
          .map((match) => match[1] ?? '')
          .filter((script) => !known.includes(script))
          .map((script) =>
            problemAt(
              page,
              index + 1,
              `npm run ${script}: the plugin template has no "${script}" script (it has ${known.join(', ')})`,
            ),
          ),
      ),
  );
}
