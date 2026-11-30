// The User guide's pictures (made by `pnpm guide-shots`) live in its `images/` folder, one folder per
// page: `images/<page>/<name>.light.png` and `.dark.png`. The Markdown is the list of shots, so every
// picture a page names must exist, every file in `images/` must be named by some page, and each
// picture needs alt text for a screen reader.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { markdownPages, pictureTargets, problemAt } from './markdown.ts';

/** The pictures a line names: `src="…"` and `srcset="…"` of a `<picture>`, or `![alt](…)`. */
function namedPictures(line: string): string[] {
  const html = [...line.matchAll(/\b(?:src|srcset)="([^"]+)"/g)].map((match) => match[1] ?? '');
  return [...html, ...pictureTargets(line)].filter((path) => !/^[a-z]+:/.test(path));
}

/** Whether a line shows a picture with no alt text: an `<img>` without it, or `![](…)`. */
function lacksAltText(line: string): boolean {
  const images = [...line.matchAll(/<img\b[^>]*>/g)].map((match) => match[0]);
  return images.some((image) => !/\balt="[^"]*[^"\s][^"]*"/.test(image)) || /!\[\s*\]\(/.test(line);
}

/** Every file under `folder` (a path on disk), relative to it, sorted. */
function filesUnder(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)))
    .sort();
}

/** What is wrong with one line of `page` (a repo path), the pictures it names added to `used`. */
function lineProblems(root: string, folder: string, page: string, used: Set<string>) {
  const name = basename(page, '.md');
  return (line: string, index: number): string[] => {
    const at = (problem: string) => problemAt(page, index + 1, problem);
    const found = lacksAltText(line) ? [at('a picture without alt text')] : [];
    for (const picture of namedPictures(line)) {
      used.add(picture);
      if (!existsSync(join(root, folder, picture))) {
        found.push(at(`names ${picture}, which doesn't exist`));
      } else if (!picture.startsWith(`images/${name}/`)) {
        found.push(at(`names ${picture}, a picture of another page; keep it in images/${name}/`));
      }
    }
    return found;
  };
}

/**
 * What is wrong with the pictures of guide folder `folder` (a repo path such as `docs/guide/user`):
 * each page's problems as `<page>:<line>: <problem>`, in page order, then `<file>: not used by any
 * page` for each file in its `images/` folder that no page names.
 */
export function pictureProblems(root: string, folder: string): string[] {
  const used = new Set<string>();
  const problems = markdownPages(root, folder).flatMap((page) =>
    readFileSync(join(root, page), 'utf8')
      .split('\n')
      .flatMap(lineProblems(root, folder, page, used)),
  );
  const unused = filesUnder(join(root, folder, 'images'))
    .map((file) => `images/${file}`)
    .filter((file) => !used.has(file))
    .map((file) => `${folder}/${file}: not used by any page`);
  return [...problems, ...unused];
}
