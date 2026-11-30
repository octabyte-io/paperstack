import type { PluginDependent } from '../plugins/plugin-needs.schemas.js';
import { andList, isNeededDetail } from '../plugins/plugin-needs.js';
import type { DisabledPlugin, Plugin, PluginList } from '../plugins/plugins.schemas.js';
import { type Command, type CommandCall, ErrorLineFailure } from './command.js';
import { changeThroughDoor, readThroughDoor } from './door-client.js';
import {
  actingAs,
  askOrCancel,
  checkCanAsk,
  confirm,
  doorRequestOf,
  pluginHintsFor,
  printedPlainly,
} from './plugin-changes.js';
import { pluginCommandHelp } from './plugin-commands.js';
import { pluginDisableCall } from './calls.js';

/**
 * Turns a plugin off, as Turn off in Settings → Plugins does, for the person `--as` names: its
 * tokens end, its waiting events are dropped and its clean-up step runs, unless it is held off.
 * While running plugins need it, it asks in the api's words first, then holds them off too.
 */
export const pluginDisable: Command = {
  ...pluginDisableCall,
  group: 'Plugins',
  synopsis: 'plugin disable <name>',
  summary: 'Turn a plugin off',
  help: pluginCommandHelp({
    usage: 'plugin disable <name> --as <email> [--yes] [--json]',
    sentence:
      'Turns a plugin off: its tokens end, its waiting events are dropped and its own clean-up step runs. It is off even when that step fails. Plugins running that need it are held off until it is on again.',
    same: 'Turn off in Settings → Plugins',
    as: 'Needs --as <email>: an active Owner or Admin, named as the doer in the audit log.',
    flags: [
      ['--as <email>', 'Who is acting: an active Owner or Admin'],
      ['--yes', 'Turn it off without asking first, holding off the plugins that need it'],
      [
        '--json',
        'Print the plugin and any clean-up warning exactly as the api answers disablePlugin',
      ],
    ],
    examples: [
      'api paperstack plugin disable hello --as sara@example.com',
      '-T api paperstack plugin disable hello --as sara@example.com --yes --json   # in a script',
    ],
  }),
  run: disablePlugin,
};

/**
 * The plugins running now that need `plugin`, directly or down a chain of needs, nearest first, as
 * a read of the plugins list answers them: those turning it off would hold off. Read only when
 * some installed plugin needs it.
 */
async function runningDependents(call: CommandCall, plugin: Plugin): Promise<PluginDependent[]> {
  if (plugin.neededBy.length === 0) return [];
  const byName = new Map((await pluginsNow(call)).map((each) => [each.name, each]));
  const reached = new Set([plugin.name]);
  const down: Plugin[] = [];
  for (let each: Plugin | undefined = plugin, index = 0; each; each = down[index++]) {
    for (const { name } of each.neededBy) {
      const dependent = byName.get(name);
      if (reached.has(name) || dependent === undefined) continue;
      reached.add(name);
      down.push(dependent);
    }
  }
  return down.filter((each) => each.runs).map(({ name, displayName }) => ({ name, displayName }));
}

/** Every plugin, as the plugins list answers now. */
const pluginsNow = async (call: CommandCall): Promise<Plugin[]> =>
  ((await readThroughDoor(call.env, '/plugins', doorRequestOf(call))) as PluginList).plugins;

/** The question asked before turning off a plugin running plugins need, in the api's words. */
interface Needed {
  code: 'plugin_is_needed';
  detail: string;
  /** Every one down the chain, nearest first. */
  dependents: PluginDependent[];
}

/**
 * A turn-off that would hold off running plugins, with no terminal to ask at and no `--yes`:
 * one `error:` line naming `--yes`, and under `--json` the code, words and dependents the api's
 * `plugin_is_needed` refusal gives.
 */
class NeededNeedsYes extends ErrorLineFailure {
  constructor(private readonly needed: Needed) {
    super(
      'needs_terminal',
      `${needed.detail} plugin disable asks before it holds them off, and no terminal is attached to answer. Add --yes to turn it off anyway.`,
      2,
    );
  }

  override get json(): unknown {
    return this.needed;
  }
}

/** Sends the turn-off of `plugin`, holding off the plugins that need it when `holdOffDependents`. */
const sendDisable = (call: CommandCall, plugin: Plugin, path: string, holdOffDependents: boolean) =>
  changeThroughDoor(
    call.env,
    'POST',
    `${path}/disable`,
    { ...doorRequestOf(call), ...(holdOffDependents && { body: { holdOffDependents } }) },
    {
      alreadySo: new Set(['plugin_already_disabled']),
      hints: pluginHintsFor(plugin, actingAs(call)),
    },
  );

/** Asks, in the api's words, to turn the plugin off all the same, unless `--yes` answers it. */
async function confirmNeeded(call: CommandCall, needed: Needed): Promise<void> {
  if (call.flags.has('yes')) return;
  if (!call.terminal.attached) throw new NeededNeedsYes(needed);
  await askOrCancel(call, `${needed.detail} Turn it off? [y/N] `);
}

/** Asks the plain question before turning a plugin off that no running plugin needs. */
async function confirmPlain(call: CommandCall, plugin: Plugin): Promise<void> {
  checkCanAsk(
    call,
    'plugin disable asks before it turns the plugin off, and no terminal is attached to answer. Add --yes to turn it off without asking.',
  );
  await confirm(
    call,
    `Turn off ${plugin.name}? Its tokens end and its waiting events are dropped. [y/N] `,
  );
}

/**
 * Warns which of the plugins asked about (`needed`) are held off now that `plugin` is off, as a
 * read of the plugins list answers: one turned off meanwhile isn't named.
 */
async function warnHeldOff(call: CommandCall, plugin: Plugin, needed: Needed): Promise<void> {
  const plugins = await pluginsNow(call);
  const held = needed.dependents.filter(({ name }) =>
    plugins.some((each) => each.name === name && each.installed?.enabled === true && !each.runs),
  );
  if (held.length === 0) return;
  const names = held.map(({ displayName }) => displayName);
  call.terminal.err(
    `warning: ${andList(names)} ${names.length === 1 ? 'is' : 'are'} held off until ${plugin.displayName} is on again.`,
  );
}

async function disablePlugin(call: CommandCall): Promise<number> {
  const { env, terminal } = call;
  const [name = ''] = call.words;
  const path = `/plugins/${encodeURIComponent(name)}`;
  const plugin = (await readThroughDoor(env, path, doorRequestOf(call))) as Plugin;
  // A plugin that isn't on asks nothing: the api answers why. Nothing is sent before the question
  // is answered. Should the plugins needing it change meanwhile, the api's answer says what
  // happened: a plain turn-off a running plugin now needs is refused, changing nothing.
  const on = plugin.installed?.enabled === true;
  const dependents = on ? await runningDependents(call, plugin) : [];
  const needed: Needed | undefined =
    dependents.length > 0
      ? {
          code: 'plugin_is_needed',
          detail: isNeededDetail(plugin.displayName, dependents),
          dependents,
        }
      : undefined;
  if (needed !== undefined) await confirmNeeded(call, needed);
  else if (on) await confirmPlain(call, plugin);
  const change = await sendDisable(call, plugin, path, needed !== undefined);
  // `printedPlainly` printed any change already so: the second test only narrows the type.
  if ((await printedPlainly(call, change, path)) || !change.changed) return 0;
  const { warning } = change.body as DisabledPlugin;
  terminal.out(
    on && !plugin.runs
      ? `Turned off ${plugin.name}. It was held off, so its clean-up step was not run.`
      : `Turned off ${plugin.name}.`,
  );
  if (warning !== null) terminal.err(`warning: ${warning}`);
  if (needed !== undefined) await warnHeldOff(call, plugin, needed);
  return 0;
}
