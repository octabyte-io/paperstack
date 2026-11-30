// The parts of a Markdown page the docs checks read: its fenced blocks and their code lines, its
// inline code spans, its links and pictures and its tables, each with the 1-based line it starts on;
// and which pages a folder holds. Every check reports a problem the same way, `<page>:<line>: <problem>`.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** A problem as every docs check reports it: `<page>:<line>: <problem>`. */
export const problemAt = (page: string, line: number, problem: string): string =>
  `${page}:${String(line)}: ${problem}`;

/** Folders never read for pages. */
const skippedFolders = new Set(['node_modules', 'dist', 'build', '.turbo']);

/**
 * The pages of `folder` (a repo path) as repo paths, sorted: its `.md` files, or the files `named`
 * takes; with `deep`, those of its subfolders too. None when the folder doesn't exist.
 */
export function markdownPages(
  root: string,
  folder: string,
  {
    deep = false,
    named = (name: string) => name.endsWith('.md'),
  }: { deep?: boolean; named?: (name: string) => boolean } = {},
): string[] {
  const walk = (at: string): string[] =>
    readdirSync(join(root, at), { withFileTypes: true }).flatMap((entry) => {
      const path = `${at}/${entry.name}`;
      if (entry.isDirectory()) return deep && !skippedFolders.has(entry.name) ? walk(path) : [];
      return named(entry.name) ? [path] : [];
    });
  return existsSync(join(root, folder)) ? walk(folder).sort() : [];
}

/** A piece of code on a page: its text and the line it starts on. */
export interface Code {
  readonly text: string;
  readonly line: number;
}

/** A line of a fenced block, its block's kind (`sh`, `ts`, '' …) besides. */
export interface CodeLine extends Code {
  readonly kind: string;
}

/** One fenced block of a page. */
export interface FencedBlock {
  /** What follows the opening fence: `sh`, `ts`, '' … */
  readonly kind: string;
  /** The opening fence's indent (a block in a list is indented). */
  readonly indent: string;
  /** The 1-based lines of its opening and closing fence (the page's last line when it never closes). */
  readonly fence: number;
  readonly end: number;
  /** The lines between its fences, as written, each with its line. */
  readonly lines: readonly Code[];
}

/** The fenced blocks of a page. A fence holding only backticks closes the open block. */
export function fencedBlocksOf(text: string): FencedBlock[] {
  const lines = text.split('\n');
  const blocks: FencedBlock[] = [];
  let open: { kind: string; indent: string; fence: number; lines: Code[] } | undefined;
  lines.forEach((line, index) => {
    if (open === undefined) {
      const fence = /^(\s*)```(\S*)/u.exec(line);
      if (fence)
        open = { kind: fence[2] ?? '', indent: fence[1] ?? '', fence: index + 1, lines: [] };
    } else if (/^\s*```\s*$/u.test(line)) {
      blocks.push({ ...open, end: index + 1 });
      open = undefined;
    } else open.lines.push({ text: line, line: index + 1 });
  });
  if (open) blocks.push({ ...open, end: lines.length });
  return blocks;
}

/**
 * The lines of a page's fenced blocks, a line ending in `\` joined with the next (as a shell reads
 * it), each with the line it starts on.
 */
export function codeLinesOf(text: string): CodeLine[] {
  return fencedBlocksOf(text).flatMap(({ kind, lines }) => {
    const code: CodeLine[] = [];
    let carried: CodeLine | undefined;
    for (const { text: line, line: at } of lines) {
      const joined: CodeLine = carried
        ? { ...carried, text: `${carried.text} ${line.trim()}` }
        : { text: line.trim(), line: at, kind };
      if (joined.text.endsWith('\\'))
        carried = { ...joined, text: joined.text.slice(0, -1).trim() };
      else {
        carried = undefined;
        code.push(joined);
      }
    }
    return code;
  });
}

/**
 * The inline code spans of a page outside its fenced blocks, a span running on over a line break
 * read as one line, each with the line it starts on.
 */
export function codeSpansOf(text: string): Code[] {
  const fenced = new Set(
    fencedBlocksOf(text).flatMap(({ fence, end }) =>
      Array.from({ length: end - fence + 1 }, (_, offset) => fence + offset),
    ),
  );
  // Fenced blocks and their fences become blank lines, so no span starts or ends in one.
  const prose = text.split('\n').map((line, index) => (fenced.has(index + 1) ? '' : line));
  // A span never runs on past the end of a paragraph, so each paragraph is read alone.
  const spans: Code[] = [];
  let start = 0;
  prose.forEach((line, index) => {
    const last = index === prose.length - 1;
    if (line.trim() !== '' && !last) return;
    const paragraph = prose.slice(start, index + 1).join('\n');
    for (const match of paragraph.matchAll(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/gu)) {
      const at = start + paragraph.slice(0, match.index).split('\n').length;
      spans.push({ text: (match[2] ?? '').replace(/\s+/gu, ' ').trim(), line: at });
    }
    start = index + 1;
  });
  return spans;
}

/** The Markdown links of a line, `[text](target)`, and its pictures, `![alt](target)`, in order. */
function linksAndPictures(line: string): { target: string; picture: boolean }[] {
  return [...line.matchAll(/(!?)\[[^\]]*\]\(([^)\s]+)[^)]*\)/gu)].map((match) => ({
    target: match[2] ?? '',
    picture: match[1] === '!',
  }));
}

/** Where the Markdown links of a line lead, not counting pictures. */
export const linkTargets = (line: string): string[] =>
  linksAndPictures(line).flatMap(({ target, picture }) => (picture ? [] : [target]));

/** The files the Markdown pictures of a line show (`![alt](file)`). */
export const pictureTargets = (line: string): string[] =>
  linksAndPictures(line).flatMap(({ target, picture }) => (picture ? [target] : []));

/** A table row: its 1-based line and its cells, trimmed. */
interface TableRow {
  readonly line: number;
  readonly cells: readonly string[];
}

/** A table of a page: the heading it is under, if any, its header row's line, and its body rows. */
export interface Table {
  readonly heading: string | undefined;
  readonly header: number;
  readonly rows: readonly TableRow[];
}

/** The cells of a table line, split at each `|` that isn't escaped. */
const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/u, '')
    .replace(/(?<!\\)\|$/u, '')
    .split(/(?<!\\)\|/u)
    .map((cell) => cell.trim());

/** The tables of a page: runs of lines starting `|`, the first the header and the second its rule. */
export function tablesOf(text: string): Table[] {
  const tables: { heading: string | undefined; header: number; rows: TableRow[] }[] = [];
  let heading: string | undefined;
  let open: (typeof tables)[number] | undefined;
  text.split('\n').forEach((line, index) => {
    if (/^#{1,6} /u.test(line)) heading = line;
    if (!line.startsWith('|')) {
      open = undefined;
      return;
    }
    if (open === undefined) {
      open = { heading, header: index + 1, rows: [] };
      tables.push(open);
    } else if (index + 1 > open.header + 1) {
      open.rows.push({ line: index + 1, cells: cellsOf(line) });
    }
  });
  return tables;
}
