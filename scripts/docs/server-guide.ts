// The Server guide's lists, kept true to what they list: the Command page's table names every
// `paperstack` command and nothing else, the Settings page's table holds exactly the settings of the
// example settings file (`.env.example`), and every setting-looking name in backticks on a Server
// guide page is one of those settings.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { commandCalls } from '../../apps/api/src/cli/calls.ts';
import { serverGuide } from './guides.ts';
import { codeSpansOf, markdownPages, problemAt, tablesOf } from './markdown.ts';

const commandPage = `${serverGuide}/command.md`;
const settingsPage = `${serverGuide}/settings.md`;
const envExample = '.env.example';

/**
 * Names that look like settings but aren't `.env` settings, each named on purpose: where it is
 * set instead.
 */
const notEnvSettings = new Map([
  ['UPLOAD_MAX_SIZE_MB', "set under the api's environment in compose.yaml"],
  ['DATABASE_URL', 'set by compose.yaml from POSTGRES_PASSWORD'],
  ['STORAGE_LOCAL_PATH', "already set in the api's image"],
  ['PLUGINS_PATH', "already set in the api's image"],
  ['GARAGE_RPC_SECRET', "Garage's own setting, in its own .env"],
  ['OLLAMA_CONTEXT_LENGTH', "Ollama's own setting"],
  ['COMPOSE_PROJECT_NAME', "Docker Compose's own setting, read from .env"],
]);

/** A name as it sits on a page: the name and its 1-based line. */
interface Named {
  readonly name: string;
  readonly line: number;
}

/** The settings of `.env.example`, set or shown commented out (`# NAME=value`), in file order. */
function envSettings(root: string): Named[] {
  return readFileSync(join(root, envExample), 'utf8')
    .split('\n')
    .flatMap((text, index) => {
      const setting = /^(?:#\s*)?([A-Z][A-Z0-9_]*)=/u.exec(text);
      return setting?.[1] === undefined ? [] : [{ name: setting[1], line: index + 1 }];
    });
}

/** The first cell's code span of each row of the table under `heading` (or of every table). */
function tableNames(text: string, heading?: string): Named[] {
  return tablesOf(text)
    .filter((table) => heading === undefined || table.heading === heading)
    .flatMap(({ rows }) =>
      rows.flatMap(({ line, cells }) => {
        const name = /^\[?`([^`]+)`/u.exec(cells[0] ?? '')?.[1];
        return name === undefined ? [] : [{ name, line }];
      }),
    );
}

/**
 * What is wrong with the Command page's table, each as `<page>:<line>: <problem>`: a row naming
 * no command, and each command with no row (at the table's heading).
 */
export function commandTableProblems(root: string): string[] {
  const heading = '## Every command';
  const text = readFileSync(join(root, commandPage), 'utf8');
  const rows = tableNames(text, heading).map(({ name: call, line }) => {
    const [first, second, third] = call.split(' ');
    const name =
      first === 'paperstack' ? (second === 'plugin' ? `plugin ${third ?? ''}` : second) : undefined;
    return { call, name, line };
  });
  const known = commandCalls.map(({ name }) => name);
  const at = text.split('\n').indexOf(heading) + 1;
  return [
    ...rows
      .filter(({ name }) => name === undefined || !known.includes(name))
      .map(({ call, line }) =>
        problemAt(commandPage, line, `\`${call}\` is not a paperstack command`),
      ),
    ...known
      .filter((name) => !rows.some((row) => row.name === name))
      .map((name) => problemAt(commandPage, at, `no row for \`paperstack ${name}\``)),
  ];
}

/**
 * What is wrong with the Settings page's table, each as `<file>:<line>: <problem>`: a row whose
 * setting `.env.example` lacks, a setting of `.env.example` with no row, and a setting listed twice.
 */
export function settingsTableProblems(root: string): string[] {
  const rows = tableNames(readFileSync(join(root, settingsPage), 'utf8'));
  const settings = envSettings(root);
  const twice = (list: Named[], file: string) =>
    list
      .filter(({ name }, index) => list.findIndex((other) => other.name === name) !== index)
      .map(({ name, line }) => problemAt(file, line, `${name} is listed twice`));
  return [
    ...rows
      .filter(({ name }) => !settings.some((setting) => setting.name === name))
      .map(({ name, line }) =>
        problemAt(settingsPage, line, `${name} is not a setting in ${envExample}`),
      ),
    ...twice(rows, settingsPage),
    ...settings
      .filter(({ name }) => !rows.some((row) => row.name === name))
      .map(({ name, line }) =>
        problemAt(envExample, line, `${name} has no row in the table of ${settingsPage}`),
      ),
    ...twice(settings, envExample),
  ];
}

/**
 * What is wrong with the setting names in backticks on the Server guide's pages, each as
 * `<page>:<line>: <problem>`: every setting-looking name (`SMTP_HOST`, also inside
 * `SMTP_HOST=smtp.example.com`) that `.env.example` lacks and that isn't named on purpose.
 */
export function settingNameProblems(root: string): string[] {
  const settings = new Set(envSettings(root).map(({ name }) => name));
  return markdownPages(root, serverGuide).flatMap((page) =>
    codeSpansOf(readFileSync(join(root, page), 'utf8')).flatMap(({ text, line }) =>
      [...text.matchAll(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/gu)]
        .map(([name]) => name)
        .filter((name) => !settings.has(name) && !notEnvSettings.has(name))
        .map((name) => problemAt(page, line, `${name} is not a setting in ${envExample}`)),
    ),
  );
}
