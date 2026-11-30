// The API report comparison of `pnpm check` and `pnpm breaking-changes`: our own checker for the ADR on SDK and
// manifest breaks. API Extractor writes one committed report per public entry of the Plugin SDK and the api client
// (`pnpm api-reports`); this compares each with the last `v*` release's copy, declaration by declaration and line
// by line:
//
// - a new declaration, or a new line in one (such as a new member), passes;
// - a removed declaration fails showing its old first line, and a removed or changed line fails showing the old
//   line and the new one;
// - a removed entry (its report is gone) fails.
//
// Comment lines (`// @public`, `// (undocumented)`) and imports are not compared. Reports of `/experimental`
// entries are skipped. A few generated declarations are judged by other checks (see `judgedElsewhere`). Lines of
// the allowed-breaks file that start with the printed break (`<entry>: <place>: <change>`) excuse it, within its
// major-number rule (allowed-breaks.ts).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

import {
  allowedBreaksFile,
  type ComparisonInput,
  excusePrintedBreaks,
  readAllowedBreaksFile,
} from './allowed-breaks.ts';
import {
  type Finding,
  type Findings,
  mergeFindings,
  noFindings,
  reportFindings,
} from './findings.ts';
import {
  apiReportFolders,
  git,
  lastReleaseTag,
  noReleaseToCompare,
  nothingReleasedToCompare,
} from './repo.ts';
import { parseVersion, type Version } from './version.ts';

const todo = `Code written against an earlier release must keep compiling: undo the change. When it is not a break (such as a new optional argument), copy its line into ${allowedBreaksFile} and end it with "Not a break, because <why>.". A "Reason: <why>." line excuses a real break only in a release that raises the major.`;

/**
 * Generated declarations another check already judges, left out so their additive changes (a new optional field,
 * a new event version) don't read as breaks here:
 * - the api client's OpenAPI types (`pnpm api:types`), which oasdiff judges as `/api/v1` at release;
 * - the api client's event types and the SDK's `sentEvents` table, written from the event catalogue, which the
 *   event catalogue checker judges.
 */
const judgedElsewhere = new Set([
  'interface components',
  'interface operations',
  'interface webhooks',
  'interface EventVersions',
  'const sentEvents',
]);

/** Whether a report file is of an `/experimental` entry (`experimental.api.md`, `ui-experimental.api.md`, …). */
export const isExperimentalEntry = (report: string) =>
  basename(report, '.api.md').split('-').includes('experimental');

/** The entry a report is for, as code imports it: the package name, then the entry path (`-` read as `/`). */
export function entryOf(report: string, text: string): string {
  const name = /^## API Report File for "([^"]+)"/m.exec(text)?.[1] ?? 'unknown package';
  const path = basename(report, '.api.md');
  return path === 'index' ? name : `${name}/${path.replaceAll('-', '/')}`;
}

export const declarationStart =
  /^(?:export )?(?:declare )?(?:abstract )?(class|interface|type|function|const|let|var|enum|namespace) ([\w$]+)/;

/**
 * The report's declarations, each by its place (`type Action`, `function definePlugin`) with its code lines: the
 * blank-line separated blocks of the ```ts part, without comment and import lines. Overloads share one place.
 */
function declarationsOf(text: string): Map<string, string[]> {
  const fence = text.split('\n');
  const start = fence.findIndex((line) => line.startsWith('```ts'));
  const end = fence.findLastIndex((line) => line.startsWith('```'));
  const declarations = new Map<string, string[]>();
  let last: string[] | undefined;
  for (const block of fence
    .slice(start + 1, end)
    .join('\n')
    .split(/\n\s*\n/)) {
    const code = block
      .split('\n')
      .map((line) => line.trimEnd())
      .filter((line) => line !== '' && !line.trimStart().startsWith('//'));
    const [first] = code;
    if (first === undefined || code.every((line) => line.startsWith('import '))) continue;
    // A block that starts indented or with a closing brace continues the last declaration (a namespace's body).
    if (last !== undefined && /^[\s}\])]/.test(first)) {
      last.push(...code);
      continue;
    }
    const kind = declarationStart.exec(first);
    const place = kind ? `${kind[1] ?? ''} ${kind[2] ?? ''}` : first;
    last = declarations.get(place) ?? [];
    last.push(...code);
    declarations.set(place, last);
  }
  return declarations;
}

/** The lines of `before` missing from `after` (by a longest common subsequence), each paired with its replacement. */
function changedLines(before: string[], after: string[]): { was: string; now?: string }[] {
  const common = Array.from({ length: before.length + 1 }, () =>
    new Array<number>(after.length + 1).fill(0),
  );
  const at = (i: number, j: number) => common[i]?.[j] ?? 0;
  for (let i = before.length - 1; i >= 0; i--)
    for (let j = after.length - 1; j >= 0; j--)
      (common[i] as number[])[j] =
        before[i] === after[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));

  const changes: { was: string; now?: string }[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  const endHunk = () => {
    changes.push(...removed.map((was, index) => ({ was, now: added[index] })));
    removed = [];
    added = [];
  };
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      endHunk();
      i++;
      j++;
    } else if (j < after.length && (i === before.length || at(i, j + 1) >= at(i + 1, j)))
      added.push(after[j++] as string);
    else removed.push(before[i++] as string);
  }
  endHunk();
  return changes;
}

/** Every removed or changed declaration line between the released report and this release's. */
function changesBetween(released: string, current: string, promise: string): Finding[] {
  const now = declarationsOf(current);
  const breaks: Finding[] = [];
  const found = (place: string, change: string) => breaks.push({ promise, place, change, todo });
  for (const [place, before] of declarationsOf(released)) {
    if (judgedElsewhere.has(place)) continue;
    const after = now.get(place);
    if (after === undefined) {
      found(
        place,
        `removed (it read "${before[0]?.trim() ?? ''}"), so code that uses it no longer compiles`,
      );
      continue;
    }
    for (const { was, now: replacement } of changedLines(before, after))
      found(
        place,
        replacement === undefined
          ? `line "${was.trim()}" removed, so code that uses it may no longer compile`
          : `"${was.trim()}" changed to "${replacement.trim()}", so code that uses it may no longer compile`,
      );
  }
  return breaks;
}

/**
 * Every break and note between the released API report `name` (its file name, such as `manifest.api.md`) and this
 * release's (`current`, `undefined` when the entry is gone), with the lines of the allowed-breaks file's text the
 * major-number rule accepts for `versions`. An `/experimental` entry's report is never compared.
 */
export function compareApiReports(
  input: Omit<ComparisonInput, 'current'> & { name: string; current: string | undefined },
): Findings {
  if (isExperimentalEntry(input.name)) return noFindings();
  const promise = entryOf(input.name, input.released);
  const found =
    input.current === undefined
      ? [
          {
            promise,
            place: 'the entry',
            change: `removed (its report ${input.name} is gone), so code that imports it no longer compiles`,
            todo,
          },
        ]
      : changesBetween(input.released, input.current, promise);
  return excusePrintedBreaks(found, input.allowedBreaks, input.versions, promise);
}

export const reportsIn = (names: string[]) => names.filter((name) => name.endsWith('.api.md'));

/**
 * Whether every declaration of the last release's API reports is still there unchanged in this release's
 * (`current`), telling `say` its progress and `complain` each break. True when there is nothing to compare with.
 */
export function apiReportsKeepReleasedDeclarations(
  current: Version,
  say: (message: string) => void,
  complain: (message: string) => void,
): boolean {
  const allowedBreaks = readAllowedBreaksFile();
  const findings = noFindings();
  const tags = new Set<string>();
  for (const folder of apiReportFolders) {
    const tag = lastReleaseTag(folder);
    if (tag === undefined) {
      say(noReleaseToCompare(folder));
      continue;
    }
    const released = reportsIn(
      git('ls-tree', '--name-only', tag, '--', `${folder}/`)
        .split('\n')
        .map((path) => basename(path)),
    );
    const now = existsSync(folder) ? reportsIn(readdirSync(folder)) : [];
    for (const name of [...new Set([...released, ...now])].sort()) {
      const path = `${folder}/${name}`;
      if (isExperimentalEntry(name)) say(`skipping ${path}: experimental entries promise nothing.`);
      else if (!released.includes(name)) say(nothingReleasedToCompare(tag, path));
      else {
        say(`comparing ${path} with ${tag}'s`);
        tags.add(tag);
        const found = compareApiReports({
          name,
          released: git('show', `${tag}:${path}`),
          current: now.includes(name) ? readFileSync(path, 'utf8') : undefined,
          allowedBreaks,
          versions: { compared: parseVersion(tag), current },
        });
        mergeFindings(findings, found);
      }
    }
  }
  const kept = reportFindings(findings, say, complain);
  if (kept && tags.size > 0)
    say(`no declaration of the API reports of ${[...tags].join(' and ')} is removed or changed.`);
  return kept;
}
