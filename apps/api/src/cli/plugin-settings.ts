import type { PluginSettings, PluginSettingValue } from '../plugins/plugin-settings.schemas.js';
import { type Command, type CommandCall, CommandFailure } from './command.js';
import { askDoor, readThroughDoor, refusalOf } from './door-client.js';
import { checkCanAsk, doorRequestOf, installFirst, pluginHints } from './plugin-changes.js';
import { pluginCommandHelp, table } from './plugin-commands.js';
import { pluginSettingsCall, settingsChangeFlags } from './calls.js';

// `paperstack plugin settings`: a plugin's settings shown and changed as Settings → Plugins → the
// plugin does, through the door, so the api's own checks and audit entry answer them.

/**
 * Shows any installed plugin's settings, or changes them in one save, all or nothing, for the
 * person `--as` names.
 */
export const pluginSettings: Command = {
  ...pluginSettingsCall,
  group: 'Plugins',
  synopsis: 'plugin settings <name>',
  summary: 'Show or change a plugin’s settings',
  help: pluginCommandHelp({
    usage:
      'plugin settings <name> [--set <key>=<value> …] [--reset <key> …] [--secret <key> …] [--secret-stdin <key>] [--as <email>] [--json]',
    sentence:
      'Shows a plugin’s settings, or changes them in one save, all or nothing: a toggle as on/off, true/false or yes/no, a number as digits, a choice by its option’s value, a pick-several list as a comma list (empty for none ticked).',
    same: 'Settings → Plugins → <plugin>',
    as: '--as only needed to change: an active Owner or Admin, named as the doer in the audit log. Showing needs none and records nothing.',
    flags: [
      ['--set <key>=<value>', 'Change a setting; give it once per setting (never a secret)'],
      ['--reset <key>', 'Bring a setting back to its default, or clear a secret'],
      ['--secret <key>', 'Set a secret, typed once at a hidden prompt'],
      ['--secret-stdin <key>', 'Set one secret read from standard input, for scripts'],
      ['--as <email>', 'Who is acting: an active Owner or Admin (only to change)'],
      [
        '--json',
        'Print the settings exactly as the api answers getPluginSettings (or savePluginSettings)',
      ],
    ],
    examples: [
      'api paperstack plugin settings ocr --set languages=eng,deu --as sara@example.com',
      '-T api paperstack plugin settings mailer --secret-stdin apiKey --as sara@example.com --json < key.txt   # in a script',
    ],
  }),
  run: settingsOf,
};

/** Settings the command refused before sending anything: one `error:` line each. */
class SettingsRefused extends CommandFailure {
  constructor(private readonly problems: string[]) {
    super('wrong_setting', problems.join(' '));
  }

  override get lines(): string[] {
    return this.problems.map((problem) => `error: ${problem}`);
  }
}

/** Where the settings of plugin `name` are read and saved. */
const pathOf = (name: string) => `/plugins/${encodeURIComponent(name)}/settings`;

async function settingsOf(call: CommandCall): Promise<number> {
  const [name = ''] = call.words;
  const current = await readSettings(call, name);
  const changing = [...call.flags].some((flag) => settingsChangeFlags.includes(flag));
  if (!changing) {
    printSettings(call, current);
    return 0;
  }
  const values = { ...valuesOf(call, current), ...(await secretsOf(call, current)) };
  const { status, body } = await askDoor(call.env, 'PATCH', pathOf(name), {
    ...doorRequestOf(call),
    body: { settings: values },
  });
  if (status < 200 || status >= 300) throw refusalOf(body, pluginHints);
  const saved = body as PluginSettings;
  if (call.json) {
    call.terminal.out(JSON.stringify(saved));
    return 0;
  }
  const keys = Object.keys(values);
  const count = keys.length === 1 ? '1 setting' : `${String(keys.length)} settings`;
  call.terminal.out(`Saved ${count} of ${name}: ${keys.join(', ')}.`);
  if (saved.missingRequired.length > 0) {
    call.terminal.err(`warning: Needs settings: ${saved.missingRequired.join(', ')}.`);
  }
  return 0;
}

/**
 * The settings of plugin `name` as the api answers them, read as `--as` when given (so who it
 * names is refused before anything changes) and as the Owner when not; one in the plugins folder
 * that isn't installed is refused with how to install it.
 */
async function readSettings(call: CommandCall, name: string): Promise<PluginSettings> {
  const as = call.values.get('as') || undefined;
  const sent = { as, stop: call.terminal.interrupted };
  try {
    return (await readThroughDoor(call.env, pathOf(name), sent)) as PluginSettings;
  } catch (error) {
    if (!(error instanceof CommandFailure) || error.code !== 'plugin_not_found') throw error;
    const inFolder = await readThroughDoor(call.env, `/plugins/${encodeURIComponent(name)}`, sent)
      .then(() => true)
      .catch(() => false);
    if (!inFolder) throw error;
    throw refusalOf(error.json, { plugin_not_found: installFirst(name, as ?? '<email>') });
  }
}

/** A setting's value as the table shows it: a secret only as whether, by whom and when it is set. */
function shown(setting: PluginSettingValue): string {
  if (setting.type === 'secret') {
    if (setting.state === 'notSet') return 'not set';
    if (setting.state === 'unreadable') return 'can’t be read';
    const by = setting.setBy === null ? '' : ` by ${setting.setBy.email}`;
    return `set${by} on ${(setting.setAt ?? '').slice(0, 10)}`;
  }
  const words = (value: string | number | boolean | string[]) => {
    if (Array.isArray(value)) return value.length === 0 ? 'none' : value.join(', ');
    return typeof value === 'boolean' ? (value ? 'on' : 'off') : String(value);
  };
  if (setting.value !== null) return words(setting.value);
  return setting.default === null ? '-' : `${words(setting.default)} (default)`;
}

/** Prints `settings` as a table, then the required ones left empty; under `--json`, as they are. */
function printSettings({ json, terminal }: CommandCall, settings: PluginSettings): void {
  if (json) {
    terminal.out(JSON.stringify(settings));
    return;
  }
  const rows = settings.settings.map((setting) => [setting.key, setting.label, shown(setting)]);
  for (const line of table([['KEY', 'LABEL', 'VALUE'], ...rows])) terminal.out(line);
  if (settings.missingRequired.length > 0) {
    terminal.out('');
    terminal.out(`Needs settings: ${settings.missingRequired.join(', ')}`);
  }
}

/** The yes and no words a toggle takes. */
const toggleWords: Record<string, boolean> = {
  on: true,
  true: true,
  yes: true,
  off: false,
  false: false,
  no: false,
};

/** Why `setting` refuses the option value `typed`, with the options it has. */
function noOption(
  setting: { label: string; options: { value: string }[] },
  typed: string,
): { problem: string } {
  const options = setting.options.map(({ value }) => value).join(', ');
  return { problem: `${setting.label} has no option ${typed}. Its options: ${options}.` };
}

/** `typed` as the value `setting` takes, or why it can't be. */
function typedValue(
  setting: PluginSettingValue,
  typed: string,
): { value: unknown } | { problem: string } {
  switch (setting.type) {
    case 'toggle': {
      const value = toggleWords[typed.toLowerCase()];
      return value === undefined
        ? { problem: `${setting.label} is on or off: type on/off, true/false or yes/no.` }
        : { value };
    }
    case 'number':
      return /^-?\d+(\.\d+)?$/.test(typed)
        ? { value: Number(typed) }
        : { problem: `${setting.label} takes a number, typed as digits.` };
    case 'select':
      return setting.options.some(({ value }) => value === typed)
        ? { value: typed }
        : noOption(setting, typed);
    case 'multi_select':
      // Which items are among its options the api judges, in its own words.
      return {
        value: typed
          .split(',')
          .map((value) => value.trim())
          .filter((value) => value !== ''),
      };
    case 'secret':
      return {
        problem: `${setting.label} is a secret, so --set would leave it in your shell history: use --secret ${setting.key} or --secret-stdin ${setting.key}.`,
      };
    case 'text':
      return { value: typed === '' ? null : typed };
  }
}

/**
 * The values to save from `--set` and `--reset`, each turned into its setting's kind; anything
 * that doesn't fit is refused, every problem at once, before anything is sent.
 */
function valuesOf({ lists }: CommandCall, current: PluginSettings): Record<string, unknown> {
  const byKey = new Map(current.settings.map((setting) => [setting.key, setting]));
  const keys = current.settings.map(({ key }) => key).join(', ');
  const unknown = (key: string) =>
    `${key} isn’t a setting of this plugin. Its settings: ${keys === '' ? 'none' : keys}.`;
  const values: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const given of lists.get('set') ?? []) {
    const at = given.indexOf('=');
    const key = given.slice(0, at);
    const setting = byKey.get(key);
    if (setting === undefined) {
      problems.push(unknown(key));
      continue;
    }
    const typed = typedValue(setting, given.slice(at + 1));
    if ('problem' in typed) problems.push(typed.problem);
    else values[key] = typed.value;
  }
  for (const key of lists.get('reset') ?? []) {
    if (byKey.has(key)) values[key] = null;
    else problems.push(unknown(key));
  }
  if (problems.length > 0) throw new SettingsRefused(problems);
  return values;
}

/**
 * The secrets to save from `--secret` (each asked for once at a hidden prompt) and
 * `--secret-stdin` (read from standard input), by key. Keys that aren't secrets and empty secrets
 * are refused, every problem at once, before anything is sent; `--secret` with no terminal to ask
 * at is refused with `needs_terminal` before anything is asked.
 */
async function secretsOf(
  call: CommandCall,
  current: PluginSettings,
): Promise<Record<string, string>> {
  const asked = call.lists.get('secret') ?? [];
  const piped = call.lists.get('secret-stdin') ?? [];
  const byKey = new Map(current.settings.map((setting) => [setting.key, setting]));
  const problems = [...asked, ...piped].flatMap((key) => {
    const setting = byKey.get(key);
    if (setting === undefined) return [`${key} isn’t a setting of this plugin.`];
    return setting.type === 'secret'
      ? []
      : [`${setting.label} isn’t a secret: use --set ${key}=<value>.`];
  });
  if (problems.length > 0) throw new SettingsRefused(problems);
  const [first] = asked;
  if (first !== undefined) {
    checkCanAsk(
      call,
      `--secret asks for the secret at a hidden prompt, and no terminal is attached to answer. Use --secret-stdin ${first} instead.`,
      null,
    );
  }
  const labelOf = (key: string) => byKey.get(key)?.label ?? key;
  const secrets: Record<string, string> = {};
  for (const key of asked)
    secrets[key] = await call.terminal.askHidden(`${labelOf(key)} (hidden): `);
  for (const key of piped) secrets[key] = (await call.terminal.readStdin()).replace(/\r?\n$/u, '');
  const empty = Object.keys(secrets).filter((key) => (secrets[key] ?? '').trim() === '');
  if (empty.length > 0) {
    throw new SettingsRefused(
      empty.map((key) => `No secret given for ${labelOf(key)}. To clear it, use --reset ${key}.`),
    );
  }
  return secrets;
}
