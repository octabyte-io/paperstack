// The Licensing page's parts table must match the repo: each part's row gives the license its
// `package.json` names and the license its own LICENSE file holds (ADR 0155). A row names its parts in
// backticks, by folder (`plugins/ai`), by package name, or by a folder pattern (`packages/*`) that takes
// every part no row names exactly; the row starting "The repository root" covers the root. The license
// check (license-check.ts) keeps the parts true to the license rules; this keeps the page true to them.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { licenseTexts, readPackage, type Spdx, workspaceFolders } from '../license-check.ts';
import { guidesFolder } from './guides.ts';
import { problemAt, tablesOf } from './markdown.ts';

const page = `${guidesFolder}/licensing.md`;
const heading = '## Which license each part uses';
const rootRow = 'The repository root';

interface Part {
  readonly folder: string;
  /** Its package name, if a row may name it so (not a template's placeholder name). */
  readonly name: string | undefined;
  readonly label: string;
  /** The `license` field of its `package.json`. */
  readonly license: unknown;
  /** The license its own license file holds: an SPDX id, `none`, or `an unknown text`. */
  readonly file: string;
}

interface Row {
  readonly line: number;
  readonly names: readonly string[];
  readonly coversRoot: boolean;
  readonly license: string | undefined;
  readonly file: string;
}

/** A problem on one line of the page. */
interface Found {
  readonly line: number;
  readonly problem: string;
}

/** Which license the file holds, compared with the texts the license check wants. */
function licenseHeld(file: string): string {
  if (!existsSync(file)) return 'none';
  const text = readFileSync(file, 'utf8');
  const spdx = (Object.keys(licenseTexts) as Spdx[]).find((id) => licenseTexts[id] === text);
  return spdx ?? 'an unknown text';
}

/** Every part the table must cover: the root, each workspace package and each scaffold template. */
function repoParts(root: string): Part[] {
  const part = (folder: string, licenseFile: string, owner?: string): Part => {
    const { name, license } = readPackage(join(root, folder));
    const label =
      folder === '.'
        ? 'the repository root'
        : owner === undefined
          ? `${name ?? folder} (${folder})`
          : `${owner} template (${folder})`;
    return {
      folder,
      name: owner === undefined ? name : undefined,
      label,
      license,
      file: licenseHeld(join(root, licenseFile)),
    };
  };
  return [
    part('.', 'LICENSE'),
    ...workspaceFolders(root)
      .sort()
      .flatMap((folder) => [
        part(folder, `${folder}/LICENSE`),
        ...(existsSync(join(root, folder, 'template', 'package.json'))
          ? [
              part(
                `${folder}/template`,
                `${folder}/LICENSE-template`,
                readPackage(join(root, folder)).name ?? folder,
              ),
            ]
          : []),
      ]),
  ];
}

const backticked = (cell: string) =>
  [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '');

/** The parts table's rows and its header's line, or undefined when no table is under its heading. */
function partsTable(text: string): { header: number; rows: Row[] } | undefined {
  const table = tablesOf(text).find((each) => each.heading === heading);
  if (table === undefined) return undefined;
  const rows = table.rows.map(({ line, cells: [part = '', file = '', license = ''] }) => ({
    line,
    names: backticked(part),
    coversRoot: part.startsWith(rootRow),
    license: backticked(license)[0],
    file: /^[\w.-]+/.exec(file)?.[0] ?? '',
  }));
  return { header: table.header, rows };
}

const patternMatches = (pattern: string, folder: string) =>
  new RegExp(`^${pattern.replaceAll('.', '\\.').replaceAll('*', '[^/]+')}$`).test(folder);

/** The parts `name` names exactly, by folder or package name; a folder pattern names none. */
const namedExactly = (parts: readonly Part[], name: string) =>
  parts.filter((part) => !name.includes('*') && (part.folder === name || part.name === name));

/**
 * Which row covers each part: the row naming it exactly (naming it in a second row is a problem),
 * else the first row whose folder pattern takes it.
 */
function rowsOfParts(parts: readonly Part[], rows: readonly Row[]) {
  const found: Found[] = [];
  const rowOf = new Map<Part, Row>();
  const place = (part: Part, row: Row) => {
    const earlier = rowOf.get(part);
    if (earlier === undefined) rowOf.set(part, row);
    else
      found.push({
        line: row.line,
        problem: `names ${part.label} again; line ${String(earlier.line)} names it already`,
      });
  };
  for (const row of rows) {
    if (row.coversRoot) place(parts[0] as Part, row);
    for (const name of row.names) for (const part of namedExactly(parts, name)) place(part, row);
  }
  for (const row of rows) {
    for (const name of row.names.filter((each) => each.includes('*'))) {
      for (const part of parts.filter((each) => patternMatches(name, each.folder))) {
        if (!rowOf.has(part)) rowOf.set(part, row);
      }
    }
  }
  return { rowOf, found };
}

/** Where a part's license field or license file differs from the row that covers it. */
function partProblems(part: Part, row: Row): Found[] {
  const found: Found[] = [];
  if (part.license !== row.license) {
    const have =
      part.license === undefined ? 'no "license"' : `"license": ${JSON.stringify(part.license)}`;
    found.push({
      line: row.line,
      problem: `${part.label} has ${have}; the table says "${row.license ?? 'nothing'}"`,
    });
  }
  if (part.file !== row.file) {
    const have = part.file === 'none' ? 'no LICENSE' : `a LICENSE holding ${part.file}`;
    found.push({
      line: row.line,
      problem: `${part.label} has ${have}; the table says ${row.file || 'nothing'}`,
    });
  }
  return found;
}

/** The names of a row that are no part of the repo; a name that looks like no path is prose. */
function unknownNames(parts: readonly Part[], row: Row): Found[] {
  return row.names
    .filter((name) =>
      name.includes('*')
        ? !parts.some((part) => patternMatches(name, part.folder))
        : namedExactly(parts, name).length === 0 && /^[@\w.-]+\/[\w./-]+$/.test(name),
    )
    .map((name) => ({
      line: row.line,
      problem: `names \`${name}\`, which is no part of the repo`,
    }));
}

/**
 * What is wrong with the Licensing page's parts table, each as `<page>:<line>: <problem>`: a part no
 * row names, a name that is no part, and a part whose license field or license file differs from its row.
 */
export function licensingTableProblems(root: string): string[] {
  const table = partsTable(readFileSync(join(root, page), 'utf8'));
  if (table === undefined) return [problemAt(page, 1, `has no parts table under "${heading}"`)];
  const parts = repoParts(root);
  const { rowOf, found } = rowsOfParts(parts, table.rows);
  return [
    ...found,
    ...parts
      .filter((part) => !rowOf.has(part))
      .map((part) => ({ line: table.header, problem: `no row names ${part.label}` })),
    ...table.rows.flatMap((row) => [
      ...parts.filter((part) => rowOf.get(part) === row).flatMap((part) => partProblems(part, row)),
      ...unknownNames(parts, row),
    ]),
  ]
    .sort((a, b) => a.line - b.line)
    .map(({ line, problem }) => problemAt(page, line, problem));
}
