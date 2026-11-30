import type { Plugin, PluginList } from '../plugins/plugins.schemas.js';
import type { Command, CommandCall } from './command.js';
import { changeThroughDoor, readThroughDoor } from './door-client.js';
import {
  actingAs,
  checkCanAsk,
  confirm,
  doorRequestOf,
  pluginHints,
  printedPlainly,
  warnOfNeeds,
} from './plugin-changes.js';
import { pluginCommandHelp, sizeOf } from './plugin-commands.js';
import { pluginInstallCall } from './calls.js';

/**
 * Installs a plugin from the plugins folder, off, as Install in Settings → Plugins does, for the
 * person `--as` names.
 */
export const pluginInstall: Command = {
  ...pluginInstallCall,
  group: 'Plugins',
  synopsis: 'plugin install <name>',
  summary: 'Install a plugin, off until it is turned on',
  help: pluginCommandHelp({
    usage: 'plugin install <name> --as <email> [--yes] [--json]',
    sentence:
      'Installs a plugin from the plugins folder, off until it is turned on, picking up any data kept from an earlier install.',
    same: 'Install in Settings → Plugins',
    as: 'Needs --as <email>: an active Owner or Admin, named as the doer in the audit log.',
    flags: [
      ['--as <email>', 'Who is acting: an active Owner or Admin'],
      ['--yes', 'Install without asking first'],
      ['--json', 'Print the plugin exactly as the api answers getPlugin'],
    ],
    examples: [
      'api paperstack plugin install hello --as sara@example.com',
      '-T api paperstack plugin install hello --as sara@example.com --yes --json   # in a script',
    ],
  }),
  run: installPlugin,
};

async function installPlugin(call: CommandCall): Promise<number> {
  const { env, terminal } = call;
  const [name = ''] = call.words;
  const sent = doorRequestOf(call);
  const path = `/plugins/${encodeURIComponent(name)}`;
  const plugin = (await readThroughDoor(env, path, sent)) as Plugin;
  const { kept } = (await readThroughDoor(env, '/plugins', sent)) as PluginList;
  const keptData = kept.find((each) => each.name === name);
  const size = keptData === undefined ? undefined : sizeOf(keptData);
  // An installed plugin asks nothing: the api answers that it is already so.
  if (plugin.installed === null) {
    checkCanAsk(
      call,
      'plugin install asks before it installs, and no terminal is attached to answer. Add --yes to install without asking.',
    );
    if (!call.flags.has('yes')) {
      terminal.err(
        plugin.scopes.length === 0
          ? 'When turned on it will ask for no scopes.'
          : `When turned on it will ask for: ${plugin.scopes.join(', ')}.`,
      );
      if (size !== undefined) terminal.err(`Its kept data (${size}) will be picked up.`);
    }
    await confirm(call, `Install ${plugin.name} ${plugin.version}? [y/N] `);
  }
  const change = await changeThroughDoor(env, 'POST', `${path}/install`, sent, {
    alreadySo: new Set(['plugin_already_installed']),
    hints: pluginHints,
  });
  // `printedPlainly` printed any change already so: the second test only narrows the type.
  if ((await printedPlainly(call, change, path)) || !change.changed) return 0;
  const installed = change.body as Plugin;
  const withData = size === undefined ? '' : `, with its kept data (${size})`;
  terminal.out(`Installed ${installed.name} ${installed.version}${withData}. It is off.`);
  terminal.out(
    `Turn it on with: paperstack plugin enable ${installed.name} --as ${actingAs(call)}`,
  );
  warnOfNeeds(call, installed);
  return 0;
}
