// The New PaperStack versions check of `pnpm breaking-changes` (release-time only): every change a release makes
// on purpose to something PaperStack promises, and every deprecated part, has its line on the Developer guide's
// "New PaperStack versions" page, so it reaches plugin developers. It fails when the page's "Allowed breaks and
// deprecations" part has no line naming, in backticks, one of:
//
// - each line of the allowed-breaks file that is a real break or a security fix (a false alarm changes nothing),
//   by what it changes: `GET /api/v1/documents` for an oasdiff line, the event name for an event no longer sent,
//   the declaration's name (`definePlugin`) or the entry for a report line, and the place for a manifest line;
// - each part marked deprecated in this release's frozen files: an `/api/v1` operation (`GET /api/v1/x`), an
//   event version (`document.renamed v1`), a manifest part (`ui.toolbar`), and an SDK or api client declaration
//   or member (`definePlugin`, `PluginContext.log`). Experimental parts are skipped, as they promise nothing.
//
// The page keeps every line for good (newest release first), while the allowed-breaks file is cleared after
// each release, so a line written for an earlier release keeps counting.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

import { allowedBreaksFile, excuseOf } from './allowed-breaks.ts';
import { type Finding, type Findings, noFindings, reportFindings } from './findings.ts';
import { experimentalMark, isExperimentalPart, isSchema, type Schema } from './json-schema.ts';
import { declarationStart, entryOf, isExperimentalEntry, reportsIn } from './report-breaks.ts';
import {
  apiReportFolders,
  eventCataloguePath,
  manifestSchemaPath,
  publicOpenApiPath,
} from './repo.ts';

export const versionsPagePath = 'docs/guide/developer/new-paperstack-versions.md';

const promise = 'New PaperStack versions';
const section = 'Allowed breaks and deprecations';

/** Something the page must name: the part as the check prints it, and the name the page must show in backticks. */
interface Named {
  readonly part: string;
  readonly name: string;
}

/** This release's frozen files, as text (`undefined` when there is none). */
export interface FrozenFiles {
  readonly publicApi?: string | undefined;
  readonly eventCatalogue?: string | undefined;
  readonly manifestSchema?: string | undefined;
  /** The API Extractor reports, each by its file name (`index.api.md`). */
  readonly reports: readonly { readonly name: string; readonly text: string }[];
}

const declarationKind = /^(?:class|interface|type|function|const|let|var|enum|namespace) /;

/** The name an allowed-breaks line's change goes by on the page (see the header). */
function nameOfBreak(line: string): string {
  const oasdiff = /^((?:GET|PUT|POST|DELETE|OPTIONS|HEAD|PATCH|TRACE) \S+)/.exec(line);
  if (oasdiff?.[1] !== undefined) return oasdiff[1];
  const event = /^Event (\S+) is no longer sent\b/i.exec(line);
  if (event?.[1] !== undefined) return event[1];
  const printed = /^([^:]+): ([^:]+): /.exec(line);
  if (printed?.[1] !== undefined && printed[2] !== undefined)
    return printed[2] === 'the entry' ? printed[1] : printed[2].replace(declarationKind, '');
  return line.replace(/\.?\s*(?:Reason:|Security fix:).*$/i, '');
}

/** The allowed-breaks lines the page must name: real breaks and security fixes, by their line number. */
function breaksToName(allowedBreaks: string): Named[] {
  return allowedBreaks
    .split('\n')
    .map((line, index) => ({ number: index + 1, text: line.trim() }))
    .filter(({ text }) => text !== '' && !text.startsWith('#') && excuseOf(text) !== 'false alarm')
    .map(({ number, text }) => ({
      part: `${allowedBreaksFile} line ${String(number)}`,
      name: nameOfBreak(text),
    }));
}

const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

function deprecatedOperations(publicApi: string): Named[] {
  const { paths } = JSON.parse(publicApi) as { paths?: Record<string, Schema> };
  return Object.entries(paths ?? {}).flatMap(([path, item]) =>
    methods.flatMap((method) => {
      const operation = item[method];
      if (!isSchema(operation) || operation.deprecated !== true) return [];
      if (operation[experimentalMark] === true) return [];
      const name = `${method.toUpperCase()} ${path}`;
      return [{ part: `deprecated /api/v1 operation ${name}`, name }];
    }),
  );
}

function deprecatedEvents(eventCatalogue: string): Named[] {
  const { events } = JSON.parse(eventCatalogue) as {
    events: { name: string; version: number; experimental?: boolean; deprecated?: unknown }[];
  };
  return events
    .filter((event) => event.deprecated !== undefined && event.experimental !== true)
    .map(({ name, version }) => {
      const named = `${name} v${String(version)}`;
      return { part: `deprecated event ${named}`, name: named };
    });
}

/** The manifest parts marked `deprecated`, by the paths the manifest checker prints (`ui.toolbar`, `events[]`). */
function deprecatedManifestParts(schema: Schema, path = ''): Named[] {
  if (isExperimentalPart(schema)) return [];
  const own =
    schema.deprecated === true && path !== ''
      ? [{ part: `deprecated manifest part ${path}`, name: path }]
      : [];
  const inner = (name: string) => (path === '' ? name : `${path}.${name}`);
  const properties = isSchema(schema.properties) ? Object.entries(schema.properties) : [];
  const branches = ['anyOf', 'oneOf', 'allOf'].flatMap((keyword) => {
    const list = schema[keyword];
    return Array.isArray(list) ? list.filter(isSchema) : [];
  });
  return [
    ...own,
    ...properties.flatMap(([name, part]) =>
      isSchema(part) ? deprecatedManifestParts(part, inner(name)) : [],
    ),
    ...(isSchema(schema.items) ? deprecatedManifestParts(schema.items, `${path}[]`) : []),
    ...(isSchema(schema.additionalProperties)
      ? deprecatedManifestParts(schema.additionalProperties, inner('*'))
      : []),
    ...branches.flatMap((branch) => deprecatedManifestParts(branch, path)),
  ];
}

/**
 * The declarations and members a report marks `@deprecated` (API Extractor writes the tag on a comment line above
 * them): a declaration by its name, a member as `<declaration>.<member>`.
 */
function deprecatedDeclarations(report: string, text: string): Named[] {
  if (isExperimentalEntry(report)) return [];
  const entry = entryOf(report, text);
  const found: Named[] = [];
  let declaration = '';
  let marked = false;
  for (const line of text.split('\n')) {
    const code = line.trim();
    if (code.startsWith('//')) {
      marked ||= code.includes('@deprecated');
      continue;
    }
    if (code === '') continue;
    const top = declarationStart.exec(line);
    if (top?.[2] !== undefined) declaration = top[2];
    const member = /^\s+(?:readonly |static |get |set )*([\w$]+)/.exec(line)?.[1];
    const name = top ? declaration : member && `${declaration}.${member}`;
    if (marked && name) found.push({ part: `deprecated ${entry} declaration ${name}`, name });
    marked = false;
  }
  return found;
}

function deprecatedParts(files: FrozenFiles): Named[] {
  return [
    ...(files.publicApi === undefined ? [] : deprecatedOperations(files.publicApi)),
    ...(files.eventCatalogue === undefined ? [] : deprecatedEvents(files.eventCatalogue)),
    ...(files.manifestSchema === undefined
      ? []
      : deprecatedManifestParts(JSON.parse(files.manifestSchema) as Schema)),
    ...files.reports.flatMap(({ name, text }) => deprecatedDeclarations(name, text)),
  ];
}

/** The names the page's "Allowed breaks and deprecations" part shows in backticks. */
function namesOnPage(page: string): Set<string> {
  const lines = page.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${section}`);
  if (start === -1) return new Set();
  const after = lines.slice(start + 1);
  const end = after.findIndex((line) => /^#{1,2} /.test(line));
  const part = (end === -1 ? after : after.slice(0, end)).join('\n');
  return new Set([...part.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? ''));
}

/**
 * A break for each real or security line of the allowed-breaks file's text, and each deprecated part of this
 * release's frozen `files`, that the New PaperStack versions `page` (`undefined` when missing) names nowhere.
 */
export function missingVersionsPageLines(input: {
  allowedBreaks: string;
  files: FrozenFiles;
  page: string | undefined;
}): Findings {
  const named = namesOnPage(input.page ?? '');
  const findings = noFindings();
  const todo = `Add a line for each to "${section}" on ${versionsPagePath}, newest release first: name it in backticks as shown, then say the release and what a plugin or script does instead.`;
  for (const { part, name } of [
    ...breaksToName(input.allowedBreaks),
    ...deprecatedParts(input.files),
  ])
    if (!named.has(name))
      findings.breaks.push({
        promise,
        place: part,
        change: `no line under "${section}" on ${versionsPagePath} names \`${name}\``,
        todo,
      } satisfies Finding);
  return findings;
}

const readIfThere = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined);

/**
 * Whether the New PaperStack versions page names every allowed break and every deprecated part of the working
 * tree (run from the repo root), telling `say` its progress and `complain` each one missing.
 */
export function versionsPageNamesEveryChange(
  say: (message: string) => void,
  complain: (message: string) => void,
): boolean {
  say(`checking ${versionsPagePath} names every allowed break and deprecated part`);
  const findings = missingVersionsPageLines({
    allowedBreaks: readIfThere(allowedBreaksFile) ?? '',
    files: {
      publicApi: readIfThere(publicOpenApiPath),
      eventCatalogue: readIfThere(eventCataloguePath),
      manifestSchema: readIfThere(manifestSchemaPath),
      reports: apiReportFolders.flatMap((folder) =>
        existsSync(folder)
          ? reportsIn(readdirSync(folder)).map((name) => ({
              name,
              text: readFileSync(`${folder}/${name}`, 'utf8'),
            }))
          : [],
      ),
    },
    page: readIfThere(versionsPagePath),
  });
  const kept = reportFindings(findings, say, complain);
  if (kept) say(`${versionsPagePath} names every allowed break and deprecated part.`);
  return kept;
}
