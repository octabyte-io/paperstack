import { holdLabels } from '../plugins/plugin-data-upgrades.js';
import type { KeptPluginData } from '../plugins/plugin-data-size.schemas.js';
import { andList } from '../plugins/plugin-needs.js';
import type { Plugin, PluginList } from '../plugins/plugins.schemas.js';
import { type Command, type CommandCall } from './command.js';
import { readThroughDoor } from './door-client.js';
import { pluginListCall } from './calls.js';

// The `paperstack plugin` commands (ADR 0087): each does what Settings → Plugins does, through the
// running api's local-only door, so the api's own handlers answer them. Call them that, never bare
// "plugin commands": the glossary keeps those words for a plugin's own buttons.

/** A command's own help: usage, one sentence, the Settings screen, `--as`, flags and examples. */
export function pluginCommandHelp(lines: {
  usage: string;
  sentence: string;
  /** The Settings screen it matches, as "Same as …". */
  same: string;
  as: string;
  /** Each flag besides `--help`, with its line. */
  flags: [flag: string, text: string][];
  examples: string[];
}): string[] {
  const flags: [string, string][] = [...lines.flags, ['--help, -h', 'Show this help']];
  const width = Math.max(...flags.map(([flag]) => flag.length)) + 3;
  return [
    `Usage: docker compose exec api paperstack ${lines.usage}`,
    '',
    lines.sentence,
    `Same as ${lines.same}.`,
    lines.as,
    '',
    'Flags:',
    ...flags.map(([flag, text]) => `  ${flag.padEnd(width)}${text}`),
    '',
    'Examples:',
    ...lines.examples.map((example) => `  docker compose exec ${example}`),
  ];
}

/** The help of `paperstack plugin` itself, listing `commands`, the `paperstack plugin` commands. */
export function pluginGroupHelp(commands: readonly Command[]): string[] {
  const width = Math.max(...commands.map(({ name }) => name.length)) - 'plugin '.length + 3;
  return [
    'Usage: docker compose exec api paperstack plugin <command> [flags]',
    '',
    'The `paperstack plugin` commands manage plugins from the server, through the running api.',
    'Same as Settings → Plugins.',
    '`plugin list`, and `plugin settings` showing settings, need no --as: they only look, and record nothing in the audit log.',
    'The commands that change something need --as <email>: an active Owner or Admin, named in the audit log.',
    '',
    'Commands:',
    ...commands.map(
      ({ name, summary }) => `  ${name.slice('plugin '.length).padEnd(width)}${summary}`,
    ),
    '',
    'Flags:',
    '  --as <email>   Who is acting: an active Owner or Admin',
    '  --yes          Say yes to the question a change asks',
    '  --json         Print the result as JSON, exactly as the api answers it',
    '  --help, -h     Show help',
    '',
    'Example, in a script:',
    '  docker compose exec -T api paperstack plugin list --json',
    '',
    'Run `paperstack plugin <command> --help` for details.',
  ];
}

/** A plugin's row in the table, with where it sorts. */
interface Row {
  group: number;
  name: string;
  version: string;
  state: string;
  problems: string[];
}

/** The order rows show in: on, off, available, kept data, can't be read. */
const groupOf = { on: 0, off: 1, available: 2, kept: 3, unreadable: 4 } as const;

/** The scopes `plugin` asks for that aren't approved yet (all of them while it isn't installed). */
export const unapprovedScopes = (plugin: Plugin): Plugin['scopes'] =>
  plugin.scopes.filter((scope) => !plugin.installed?.approvedScopes.includes(scope));

/**
 * Why `plugin` can't be used here, in the words Settings → Plugins shows (the api's own problems
 * for a held-off plugin), its unmet needs as "Needs OCR >=1.2.0 and AI *".
 */
function problemsOf(plugin: Plugin): string[] {
  const missing = plugin.installed?.missingSettings ?? [];
  // Only a plugin that is on "Needs approval".
  const approval = plugin.state === 'enabled' ? unapprovedScopes(plugin) : [];
  const held: Partial<Record<Plugin['state'], string[]>> = {
    doesnt_fit: plugin.problems,
    missing: plugin.problems,
    cant_be_read: plugin.problems,
    update_failed: [holdLabels.update_failed, ...plugin.problems],
    data_newer: [holdLabels.data_newer, ...plugin.problems],
  };
  const needs = plugin.unmetNeeds.map(({ displayName, range }) => `${displayName} ${range}`);
  return [
    ...(held[plugin.state] ?? []),
    ...(needs.length > 0 ? [`Needs ${andList(needs)}`] : []),
    ...(plugin.state === 'enabled' && missing.length > 0
      ? [`Needs settings: ${missing.map(({ label }) => label).join(', ')}`]
      : []),
    ...(approval.length > 0 ? [`Needs approval: ${approval.join(', ')}`] : []),
  ];
}

/** The row of a plugin in the folder, or installed with its folder held off. */
function pluginRow(plugin: Plugin): Row {
  const { installed } = plugin;
  const group = installed ? (installed.enabled ? 'on' : 'off') : 'available';
  // One that is on and doesn't run is held off; one that is off only by its folder.
  const heldOff =
    installed !== null &&
    (installed.enabled ? !plugin.runs : !['installed', 'enabled'].includes(plugin.state));
  return {
    group: groupOf[group],
    name: plugin.name,
    version: plugin.version,
    state: heldOff ? `${group} (held off)` : group,
    problems: problemsOf(plugin),
  };
}

/** "3 records (under 0.1 MB)", "1 record": a size as Settings → Plugins words it. */
export function sizeOf({ data }: Pick<KeptPluginData, 'data'>): string {
  const records = `${data.records.toLocaleString('en')} ${data.records === 1 ? 'record' : 'records'}`;
  if (data.sizeMb === null) return records;
  const mb =
    data.sizeMb < 0.1
      ? 'under 0.1 MB'
      : `${data.sizeMb.toLocaleString('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
  return `${records} (${mb})`;
}

/** Every row of `list`, in the table's order. */
function rowsOf(list: PluginList): Row[] {
  const rows = [
    ...list.plugins.map(pluginRow),
    ...list.kept.map((kept) => ({
      group: groupOf.kept,
      name: kept.name,
      version: '-',
      state: 'kept data',
      problems: [
        list.plugins.some(({ name }) => name === kept.name)
          ? `${sizeOf(kept)} kept, picked up on install`
          : `${sizeOf(kept)} kept, folder gone`,
      ],
    })),
    ...list.unreadable.map(({ folder, problems }) => ({
      group: groupOf.unreadable,
      name: folder,
      version: '-',
      state: 'can’t be read',
      problems,
    })),
  ];
  return rows.sort((a, b) => a.group - b.group || a.name.localeCompare(b.name));
}

/** `cells` as lines of a table, each column as wide as its widest cell. */
export function table(cells: string[][]): string[] {
  const widths = (cells[0] ?? []).map((_, column) =>
    Math.max(...cells.map((line) => line[column]?.length ?? 0)),
  );
  return cells.map((line) =>
    line
      .map((cell, column) => cell.padEnd((widths[column] ?? 0) + 3))
      .join('')
      .trimEnd(),
  );
}

/**
 * Lists every plugin as Settings → Plugins shows it, in one table: its name, version, state and
 * problems. Needs no `--as`, and records nothing.
 */
export const pluginList: Command = {
  ...pluginListCall,
  group: 'Plugins',
  synopsis: 'plugin list',
  summary: 'List every plugin, its state and its problems',
  help: pluginCommandHelp({
    usage: 'plugin list [--json]',
    sentence:
      'Lists every plugin in the plugins folder, installed or not, with its version, state (on, off, available, kept data, can’t be read) and problems.',
    same: 'Settings → Plugins',
    as: 'Needs no --as: it only looks, and records nothing in the audit log.',
    flags: [['--json', 'Print the list exactly as the api answers listPlugins']],
    examples: [
      'api paperstack plugin list',
      '-T api paperstack plugin list --json   # in a script',
    ],
  }),
  run: listPlugins,
};

async function listPlugins({ json, env, terminal }: CommandCall): Promise<number> {
  const list = (await readThroughDoor(env, '/plugins')) as PluginList;
  if (json) {
    terminal.out(JSON.stringify(list));
    return 0;
  }
  const rows = rowsOf(list).map(({ name, version, state, problems }) => [
    name,
    version,
    state,
    problems.join('; '),
  ]);
  for (const line of table([['NAME', 'VERSION', 'STATE', 'PROBLEMS'], ...rows])) {
    terminal.out(line);
  }
  return 0;
}
