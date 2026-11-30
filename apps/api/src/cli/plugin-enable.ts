import type { Plugin } from '../plugins/plugins.schemas.js';
import type { Command, CommandCall } from './command.js';
import { changeThroughDoor, readThroughDoor } from './door-client.js';
import {
  actingAs,
  askOrCancel,
  checkCanAsk,
  doorRequestOf,
  pluginHintsFor,
  printedPlainly,
  warnOfNeeds,
} from './plugin-changes.js';
import { pluginCommandHelp, unapprovedScopes } from './plugin-commands.js';
import { scopeLines } from './scope-words.js';
import { pluginEnableCall } from './calls.js';

/**
 * Turns an installed plugin on, approving the scopes it asks for, as Turn on in Settings → Plugins
 * does, for the person `--as` names; on a plugin that is on and "Needs approval", approves its new
 * scopes. A script names the scopes it approves with `--approve`: `--yes` never approves.
 */
export const pluginEnable: Command = {
  ...pluginEnableCall,
  group: 'Plugins',
  synopsis: 'plugin enable <name>',
  summary: 'Approve a plugin’s scopes and turn it on',
  help: pluginCommandHelp({
    usage: 'plugin enable <name> --as <email> [--approve=<scopes>] [--json]',
    sentence:
      'Turns an installed plugin on, approving the scopes it asks for; on a plugin that is on and Needs approval, approves its new scopes.',
    same: 'Turn on in Settings → Plugins',
    as: 'Needs --as <email>: an active Owner or Admin, named as the doer in the audit log.',
    flags: [
      ['--as <email>', 'Who is acting: an active Owner or Admin'],
      [
        '--approve=<scopes>',
        'The scopes you approve, comma-separated, instead of being asked (--yes never approves)',
      ],
      ['--json', 'Print the plugin exactly as the api answers getPlugin'],
    ],
    examples: [
      'api paperstack plugin enable hello --as sara@example.com',
      '-T api paperstack plugin enable hello --as sara@example.com --approve=documents:read --json   # in a script',
    ],
  }),
  run: enablePlugin,
};

/** "1 scope", "3 scopes". */
const scopeCount = (count: number) => (count === 1 ? '1 scope' : `${String(count)} scopes`);

/** Says what turning `plugin` (off) on approves and what it hears, and asks to go ahead. */
async function askTurnOn(call: CommandCall, plugin: Plugin, asked: Plugin['scopes']) {
  const { err } = call.terminal;
  const named = `${plugin.name} ${plugin.version}`;
  if (asked.length > 0) {
    err(`${named} asks for these scopes:`);
    for (const line of scopeLines(asked)) err(line);
  } else if (plugin.scopes.length > 0) {
    err(`${named} asks for no new scopes: ${plugin.scopes.join(', ')} were approved before.`);
  } else err(`${named} asks for no scopes.`);
  err(
    plugin.events.length > 0
      ? `It will hear these events: ${plugin.events.join(', ')}.`
      : 'It will hear no events.',
  );
  await askOrCancel(
    call,
    asked.length > 0
      ? `Approve all ${scopeCount(asked.length)} and turn it on? [y/N] `
      : 'Turn it on? [y/N] ',
  );
}

/** Says which new scopes `plugin` (on, "Needs approval") asks for, and asks to approve them. */
async function askApprove(call: CommandCall, plugin: Plugin, asked: Plugin['scopes']) {
  const { err } = call.terminal;
  err(
    `${plugin.name} is on, and version ${plugin.version} asks for ${scopeCount(asked.length)} more:`,
  );
  for (const line of scopeLines(asked)) err(line);
  err('It keeps running on its old approval until then.');
  await askOrCancel(call, `Approve ${asked.length === 1 ? 'it' : 'them'}? [y/N] `);
}

async function enablePlugin(call: CommandCall): Promise<number> {
  const { env, terminal, values } = call;
  const [name = ''] = call.words;
  const sent = doorRequestOf(call);
  const path = `/plugins/${encodeURIComponent(name)}`;
  const plugin = (await readThroughDoor(env, path, sent)) as Plugin;
  const asked = unapprovedScopes(plugin);
  const approving = plugin.state === 'enabled' && asked.length > 0;
  const given = values.get('approve');
  // A plugin that can't be turned on now asks nothing, and approves nothing: the api answers why.
  const canAsk =
    plugin.installed !== null &&
    plugin.installed.missingSettings.length === 0 &&
    (approving || (plugin.state === 'installed' && plugin.unmetNeeds.length === 0));
  if (given === undefined && canAsk) {
    checkCanAsk(
      call,
      'plugin enable asks you to approve the scopes the plugin asks for, and no terminal is attached to answer. Add --approve=<scopes> naming the scopes you approve.',
      'approve',
    );
    await (approving ? askApprove : askTurnOn)(call, plugin, asked);
  }
  const approvedScopes =
    given === undefined
      ? canAsk
        ? asked
        : []
      : given
          .split(',')
          .map((scope) => scope.trim())
          .filter((scope) => scope !== '');
  const change = await changeThroughDoor(
    env,
    'POST',
    `${path}/${approving ? 'approve-scopes' : 'enable'}`,
    { ...sent, body: { approvedScopes } },
    {
      alreadySo: new Set(['plugin_already_enabled']),
      hints: pluginHintsFor(plugin, actingAs(call)),
    },
  );
  // A plugin on already is left held off while a plugin it needs isn't running.
  const printed = await printedPlainly(call, change, path);
  if (!printed && change.changed) {
    if (approving) terminal.out(`Approved the new scopes of ${plugin.name}: ${asked.join(', ')}.`);
    else terminal.out(`Turned on ${plugin.name}.`);
  }
  warnOfNeeds(call, change.changed ? (change.body as Plugin) : plugin);
  return 0;
}
