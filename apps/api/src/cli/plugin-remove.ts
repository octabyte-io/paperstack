import type { PluginDataSize } from '../plugins/plugin-data-size.schemas.js';
import type { Plugin } from '../plugins/plugins.schemas.js';
import { type Command, type CommandCall, CommandFailure, ErrorLineFailure } from './command.js';
import { changeThroughDoor, type DoorChange, readThroughDoor } from './door-client.js';
import {
  actingAs,
  askYesOrNo,
  checkCanAsk,
  confirm,
  doorRequestOf,
  pluginHints,
  pluginHintsFor,
  readIfFound,
} from './plugin-changes.js';
import { pluginCommandHelp, sizeOf } from './plugin-commands.js';
import { pluginRemoveCall } from './calls.js';

/**
 * Uninstalls a plugin that is off, as Uninstall in Settings → Plugins does, for the person `--as`
 * names, keeping its data (the easy, safe answer) or deleting it for good with its name typed
 * (ADR 0082); for a plugin no longer installed it deletes the data kept from it.
 */
export const pluginRemove: Command = {
  ...pluginRemoveCall,
  group: 'Plugins',
  synopsis: 'plugin remove <name>',
  summary: 'Uninstall a plugin, keeping or deleting its data',
  help: pluginCommandHelp({
    usage:
      'plugin remove <name> --as <email> [--keep-data | --delete-data=<name>] [--yes] [--json]',
    sentence:
      'Uninstalls a plugin that is off: its settings and secrets, scope approval, tokens and job runs go, and its data is kept for installing again or deleted for good. For a plugin no longer installed, deletes the data kept from it.',
    same: 'Uninstall in Settings → Plugins',
    as: 'Needs --as <email>: an active Owner or Admin, named as the doer in the audit log.',
    flags: [
      ['--as <email>', 'Who is acting: an active Owner or Admin'],
      ['--keep-data', 'Keep its data, so installing it again picks it up'],
      ['--delete-data=<name>', 'Delete its data for good: the plugin’s name, typed again'],
      ['--yes', 'Uninstall a plugin without data without asking first'],
      [
        '--json',
        'Print the plugin exactly as the api answers getPlugin afterwards (null when none is left)',
      ],
    ],
    examples: [
      'api paperstack plugin remove hello --as sara@example.com',
      '-T api paperstack plugin remove hello --as sara@example.com --keep-data --yes --json   # in a script',
    ],
  }),
  run: removePlugin,
};

/** What happens to the plugin's data: kept, or deleted for good. */
type DataChoice = 'keep' | 'delete';

const wrongName = (name: string) =>
  new ErrorLineFailure('cancelled', `that isn’t ${name}. Nothing was deleted.`);

/** The data choice the flags make, if any; `--delete-data` must name the plugin. */
function choiceOf({ flags, values }: CommandCall, name: string): DataChoice | undefined {
  const keep = flags.has('keep-data');
  if (keep && flags.has('delete-data')) {
    throw new CommandFailure('wrong_usage', 'Give --keep-data or --delete-data, not both.', 2);
  }
  if (flags.has('delete-data')) {
    if (values.get('delete-data') !== name) throw wrongName(name);
    return 'delete';
  }
  return keep ? 'keep' : undefined;
}

/** Asks for the plugin's name to be typed before its data is deleted for good. */
async function askForName({ terminal }: CommandCall, name: string): Promise<void> {
  const typed = await terminal.ask(
    `Deleting it can’t be undone. Type ${name} to delete its data for good: `,
  );
  if (typed.trim() !== name) throw wrongName(name);
}

/** Asks whether to keep the data of a plugin that has some: Enter keeps it. */
async function askKeep(call: CommandCall, name: string): Promise<DataChoice> {
  if (await askYesOrNo(call, 'Keep its data, so installing again picks it up? [Y/n] ', true)) {
    return 'keep';
  }
  await askForName(call, name);
  return 'delete';
}

async function removePlugin(call: CommandCall): Promise<number> {
  const [name = ''] = call.words;
  const choice = choiceOf(call, name);
  const path = `/plugins/${encodeURIComponent(name)}`;
  const plugin = (await readIfFound(call, path)) as Plugin | null;
  const data = (await readIfFound(call, `${path}/data`)) as PluginDataSize | null;
  // Neither answers: the api's own `plugin_not_found` refusal.
  if (plugin === null && data === null) await readThroughDoor(call.env, path, doorRequestOf(call));
  if (plugin?.installed) return uninstall(call, plugin, data, choice, path);
  if (data !== null && data.records > 0) return deleteKept(call, plugin, data, choice, path);
  // Not installed and nothing kept: the api answers that it is already so.
  const change = await changeThroughDoor(call.env, 'DELETE', path, doorRequestOf(call), {
    alreadySo: new Set(['plugin_not_installed']),
    hints: pluginHints,
  });
  return printedAfter(call, change, path, `Uninstalled ${name}.`);
}

async function uninstall(
  call: CommandCall,
  plugin: Plugin,
  data: PluginDataSize | null,
  given: DataChoice | undefined,
  path: string,
): Promise<number> {
  const { terminal } = call;
  const hasData = data !== null && data.records > 0;
  let choice = given ?? 'keep';
  // It asks even when the api is to refuse it (it is on, or installed plugins need it): nothing is
  // sent unanswered, so should that change meanwhile, it is uninstalled only as answered.
  if (hasData && given === undefined) {
    checkCanAsk(
      call,
      `plugin remove asks what happens to the plugin’s data, and no terminal is attached to answer. Add --keep-data to keep it, or --delete-data=${plugin.name} to delete it for good.`,
      null,
    );
    terminal.err(goesLine);
    terminal.err(`Its data: ${sizeOf({ data })}.`);
    choice = await askKeep(call, plugin.name);
  } else if (hasData) {
    // The flags answer the data question; whoever is at a terminal still hears what goes.
    if (terminal.attached) terminal.err(goesLine);
  } else {
    checkCanAsk(
      call,
      'plugin remove asks before it uninstalls, and no terminal is attached to answer. Add --yes to uninstall without asking.',
    );
    if (!call.flags.has('yes')) terminal.err(goesLine);
    await confirm(call, `Uninstall ${plugin.name}? [y/N] `);
  }
  const change = await changeThroughDoor(
    call.env,
    'DELETE',
    `${path}?data=${choice}`,
    doorRequestOf(call),
    { alreadySo: new Set(), hints: pluginHintsFor(plugin, actingAs(call)) },
  );
  const done = !hasData
    ? `Uninstalled ${plugin.name}.`
    : choice === 'keep'
      ? `Uninstalled ${plugin.name}. Its data is kept, so installing it again picks it up.`
      : `Uninstalled ${plugin.name} and deleted its data for good.`;
  return printedAfter(call, change, path, done);
}

const goesLine =
  'Uninstalling it removes its settings and secrets, its scope approval, its tokens and its job runs.';

async function deleteKept(
  call: CommandCall,
  plugin: Plugin | null,
  data: PluginDataSize,
  given: DataChoice | undefined,
  path: string,
): Promise<number> {
  const { terminal } = call;
  const [name = ''] = call.words;
  if (given === 'keep') {
    const detail = `${name} isn’t installed, and its data stays kept.`;
    return printedAfter(call, { changed: false, detail }, path, '');
  }
  if (given === undefined) {
    checkCanAsk(
      call,
      `plugin remove asks for the plugin’s name before it deletes its kept data, and no terminal is attached to answer. Add --delete-data=${name} to delete it for good.`,
      null,
    );
    const where = plugin === null ? ' and its folder is gone' : '';
    terminal.err(`${name} isn’t installed${where}, but its data is kept (${sizeOf({ data })}).`);
    await askForName(call, name);
  }
  const change = await changeThroughDoor(call.env, 'DELETE', `${path}/data`, doorRequestOf(call), {
    alreadySo: new Set(),
    hints: pluginHints,
  });
  return printedAfter(call, change, path, `Deleted the kept data of ${name} for good.`);
}

/**
 * Prints what `change` came to: under `--json` the plugin as `getPlugin` answers it now (null when
 * none is left), otherwise `done`, or the api's sentence when it was already so.
 */
async function printedAfter(
  call: CommandCall,
  change: DoorChange,
  path: string,
  done: string,
): Promise<number> {
  if (call.json) call.terminal.out(JSON.stringify(await readIfFound(call, path)));
  else call.terminal.out(change.changed ? done : change.detail);
  return 0;
}
