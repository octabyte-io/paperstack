import { andList, unmetNeedWords } from '../plugins/plugin-needs.js';
import type { Plugin } from '../plugins/plugins.schemas.js';
import { cancelled, type CommandCall, CommandFailure, ErrorLineFailure } from './command.js';
import { type DoorChange, type DoorRequest, readThroughDoor } from './door-client.js';

// What every changing `paperstack plugin` command shares: who is acting (`--as`, ADR 0089), its
// one question, and the hints printed after the api's own refusal.

/** The `--as` email of a changing command (the call is refused before it runs without one). */
export const actingAs = ({ values }: CommandCall): string => values.get('as') ?? '';

/** How a changing command sends its requests through the door: as `--as`, stopped by Ctrl+C. */
export const doorRequestOf = (call: CommandCall): DoorRequest => ({
  as: actingAs(call),
  stop: call.terminal.interrupted,
});

/**
 * Refuses at once, with `needs_terminal`, a command about to ask with no terminal to ask at (cron,
 * CI, `docker compose exec -T`, a pipe), unless the flag `answeredBy` (`--yes`; null for a question
 * no flag answers) answers for it; `detail` names the flag to add. `--json` never counts as yes.
 * Call it only once a question would really be asked.
 */
export function checkCanAsk(
  call: CommandCall,
  detail: string,
  answeredBy: string | null = 'yes',
): void {
  if ((answeredBy === null || !call.flags.has(answeredBy)) && !call.terminal.attached) {
    throw new ErrorLineFailure('needs_terminal', detail, 2);
  }
}

/**
 * Asks `question` ("… [y/N] ") unless `--yes` answers it, and throws "Cancelled. Nothing changed."
 * for any answer but yes.
 */
export async function confirm(call: CommandCall, question: string): Promise<void> {
  if (!call.flags.has('yes')) await askOrCancel(call, question);
}

/** Asks `question` ("… [y/N] ") and throws "Cancelled. Nothing changed." for any answer but yes. */
export async function askOrCancel(call: CommandCall, question: string): Promise<void> {
  if (!(await askYesOrNo(call, question, false))) throw cancelled();
}

/**
 * Asks the yes-or-no `question` and answers whether it was yes; Enter answers `onEnter` ("[Y/n]"
 * when true, "[y/N]" when not), and anything but yes or no throws "Cancelled. Nothing changed.".
 */
export async function askYesOrNo(
  { terminal }: CommandCall,
  question: string,
  onEnter: boolean,
): Promise<boolean> {
  const answer = (await terminal.ask(question)).trim();
  if (answer === '') return onEnter;
  if (/^y(es)?$/i.test(answer)) return true;
  if (/^no?$/i.test(answer)) return false;
  throw cancelled();
}

/** The `hint:` lines printed after the api's refusal, by its code (never under `--json`). */
export const pluginHints: Partial<Record<string, string>> = {
  plugin_worker_down: 'start the worker: docker compose up -d worker',
};

/**
 * The hints after a refusal of a change to `plugin` made `--as` `as`: `pluginHints`, and those
 * naming the next command to type for it.
 */
export const pluginHintsFor = (
  plugin: Pick<Plugin, 'name' | 'scopes' | 'installed'>,
  as: string,
): Partial<Record<string, string>> => ({
  ...pluginHints,
  plugin_not_installed: installFirst(plugin.name, as),
  plugin_needs_settings: fillThemIn(
    plugin.name,
    (plugin.installed?.missingSettings ?? []).map(({ key }) => key),
    as,
  ),
  plugin_scopes_not_approved: `run it again with --approve=${plugin.scopes.join(',')}`,
  plugin_enabled: `turn it off first: paperstack plugin disable ${plugin.name} --as ${as}`,
});

/** The hint naming how to install plugin `name`, `--as` `as`. */
export const installFirst = (name: string, as: string) =>
  `install it first: paperstack plugin install ${name} --as ${as}`;

/** The hint naming how to fill in the required settings `keys` of plugin `name`, `--as` `as`. */
const fillThemIn = (name: string, keys: readonly string[], as: string) =>
  `fill them in: paperstack plugin settings ${name} ${keys.map((key) => `--set ${key}=…`).join(' ')} --as ${as}`;

/** Reads `path` through the door as `readThroughDoor` does, answering null for `plugin_not_found`. */
export async function readIfFound(call: CommandCall, path: string): Promise<unknown> {
  try {
    return await readThroughDoor(call.env, path, doorRequestOf(call));
  } catch (error) {
    if (error instanceof CommandFailure && error.code === 'plugin_not_found') return null;
    throw error;
  }
}

/**
 * Prints what change `change` to the plugin at `path` came to when nothing more needs saying:
 * under `--json` the api's body (the plugin as `getPlugin` answers it when it was already so), and
 * otherwise the api's sentence when it was already so. Answers whether it printed.
 */
export async function printedPlainly(
  call: CommandCall,
  change: DoorChange,
  path: string,
): Promise<boolean> {
  const { env, json, terminal } = call;
  if (json) {
    const answer = change.changed
      ? change.body
      : await readThroughDoor(env, path, doorRequestOf(call));
    terminal.out(JSON.stringify(answer));
    return true;
  }
  if (change.changed) return false;
  terminal.out(change.detail);
  return true;
}

/**
 * Warns, on the error output, that `plugin` is left waiting on plugins it needs that aren't running
 * ("warning: Needs Auto-tag >=1.0.0 (it is off)."); never under `--json`, whose body says so.
 */
export function warnOfNeeds({ json, terminal }: CommandCall, plugin: Plugin): void {
  if (json || plugin.unmetNeeds.length === 0) return;
  terminal.err(`warning: Needs ${andList(plugin.unmetNeeds.map(unmetNeedWords))}.`);
}
