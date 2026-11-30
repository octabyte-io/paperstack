// Every TypeScript and JavaScript block in the guides and the package READMEs is an exact copy of
// part of a tested example file, or says why not, so a sample never rots. A marker comment above the
// block (the nearest line that isn't blank) says which:
//
//   <!-- copied from packages/plugin-sdk/src/testing/guide/invoice-checker/src/events.ts -->
//   <!-- not a copy: a recipe to add to the scaffold's own file -->
//
// A copy may be cut out of a nested spot and shown at any indent, as long as every line of it moved
// by the same amount. A block of any other kind (json, sh) is checked too when it is marked copied.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { guidesFolder } from './guides.ts';
import { fencedBlocksOf, markdownPages, problemAt } from './markdown.ts';

/** Where the tested examples live: each is type-checked and run by its package's own tests. */
const exampleFolders = ['packages/plugin-sdk/src/testing/guide/', 'packages/api-client/examples/'];

/** The kinds of block that must be a copy or say why not. */
const checkedKinds = new Set(['ts', 'tsx', 'js']);

/** The pages whose code samples are checked: every guide page and every package README. */
export function samplePages(root: string): string[] {
  return [
    ...markdownPages(root, guidesFolder, { deep: true }),
    ...markdownPages(root, 'packages', { deep: true, named: (name) => name === 'README.md' }),
  ].sort();
}

/** A marker comment: its text inside `<!-- -->` and its 1-based line. */
interface Marker {
  readonly text: string;
  readonly line: number;
}

/** One fenced block of a page: its kind, the 1-based line of its opening fence, and its lines. */
interface Block {
  readonly kind: string;
  readonly fence: number;
  readonly marker: Marker | undefined;
  readonly lines: string[];
}

/** The marker above the line at `index` (0-based): the nearest line that isn't blank, if it is one. */
function markerAbove(lines: readonly string[], index: number): Marker | undefined {
  let above = index - 1;
  while (above >= 0 && (lines[above] ?? '').trim() === '') above -= 1;
  const marker = /^\s*<!--\s*((?:copied from|not a copy:).*?)\s*-->\s*$/u.exec(lines[above] ?? '');
  return marker?.[1] === undefined ? undefined : { text: marker[1], line: above + 1 };
}

/**
 * The fenced blocks of a page, each with the marker above it, if any. A block indented in a list
 * loses its fence's indent.
 */
function blocksOf(text: string): Block[] {
  const lines = text.split('\n');
  return fencedBlocksOf(text).map(({ kind, indent, fence, lines: code }) => ({
    kind,
    fence,
    marker: markerAbove(lines, fence - 1),
    lines: code.map(({ text: line }) =>
      (line.startsWith(indent) ? line.slice(indent.length) : line).trimEnd(),
    ),
  }));
}

/** Whether `copy` matches `lines` from `start`, every line moved by the same indent. */
function matchesAt(copy: readonly string[], lines: readonly string[], start: number): boolean {
  let indent: string | undefined;
  return copy.every((line, offset) => {
    const original = lines[start + offset];
    if (original === undefined) return false;
    if (line === '') return original === '';
    if (!original.endsWith(line)) return false;
    const moved = original.slice(0, original.length - line.length);
    if (!/^\s*$/u.test(moved)) return false;
    indent ??= moved;
    return moved === indent;
  });
}

/** How many of `copy`'s first lines are a copy of part of `lines`: all of them for a true copy. */
function copiedLines(copy: readonly string[], lines: readonly string[]): number {
  for (let length = copy.length; length > 0; length -= 1) {
    const part = copy.slice(0, length);
    if (lines.some((_, start) => matchesAt(part, lines, start))) return length;
  }
  return 0;
}

/** What is wrong with one marked-copied block, each as `<page>:<line>: <problem>`. */
function copyProblems(root: string, page: string, block: Block, marker: Marker): string[] {
  const file = marker.text.replace(/^copied from\s*/u, '');
  if (!exampleFolders.some((folder) => file.startsWith(folder))) {
    const folders = exampleFolders.join(' and ');
    return [
      problemAt(
        page,
        marker.line,
        `names ${file}, which isn’t a tested example (those live in ${folders})`,
      ),
    ];
  }
  if (!existsSync(join(root, file))) {
    return [problemAt(page, marker.line, `names ${file}, which doesn’t exist`)];
  }
  const lines = readFileSync(join(root, file), 'utf8')
    .split('\n')
    .map((line) => line.trimEnd());
  const copied = copiedLines(block.lines, lines);
  if (copied === block.lines.length) return [];
  return [problemAt(page, block.fence + 1 + copied, `not a copy of ${file} from here on`)];
}

/**
 * What is wrong with the code samples of `page` (a repo path), each as `<page>:<line>: <problem>`,
 * in the order a reader meets them.
 */
export function codeSampleProblems(root: string, page: string): string[] {
  return blocksOf(readFileSync(join(root, page), 'utf8')).flatMap((block) => {
    const { marker, kind, fence } = block;
    if (marker?.text.startsWith('copied from')) return copyProblems(root, page, block, marker);
    if (marker !== undefined) {
      return marker.text.replace(/^not a copy:/u, '').trim() === ''
        ? [problemAt(page, marker.line, 'says it is not a copy but not why')]
        : [];
    }
    if (!checkedKinds.has(kind)) return [];
    return [
      problemAt(
        page,
        fence,
        `a ${kind} block with no marker above it: <!-- copied from <tested example file> --> or <!-- not a copy: <why> -->`,
      ),
    ];
  });
}
