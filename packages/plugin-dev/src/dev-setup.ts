// Leaves a running dev stack one step from trying the plugin: the Dev organization set up, the
// plugin installed, turned on and its scopes approved. All of it goes through the server's own
// `paperstack` command in the api container (ADR 0087, ADR 0094), in its script forms, checking
// each step first and doing only what is missing, so a restart never repeats work or wipes data.
import type { DockerResult } from './docker.js';
import type { CommandOutput } from './paperstack.js';

/** The throwaway Dev organization and its Owner, the same on every laptop. */
export const devSignIn = {
  organization: 'Dev organization',
  name: 'Developer',
  email: 'dev@example.com',
  password: 'paperstack-dev',
} as const;

/** Runs `paperstack <args>` in the api container, giving it `input` on standard input. */
export type ServerCommand = (args: string[], input?: string) => Promise<DockerResult>;

/** A plugin as the server's `plugin list --json` lists it: the parts set-up reads. */
interface ListedPlugin {
  name: string;
  scopes: string[];
  state: string;
  problems: string[];
  installed: {
    enabled: boolean;
    approvedScopes: string[];
    missingSettings: { key: string; label: string }[];
  } | null;
}

interface PluginList {
  plugins: ListedPlugin[];
  unreadable: { folder: string; problems: string[] }[];
}

/** Where the plugin stands once set-up is done: a short status and every problem it has. */
export interface PluginStatus {
  status: string;
  problems: string[];
}

type Answer<T> = { ok: true; body: T } | { ok: false; code: string | undefined; detail: string };

/** The status words for a plugin's state that isn't plain on or off. */
const stateWords: Record<string, string> = {
  doesnt_fit: "Doesn't fit",
  missing: 'Missing',
  cant_be_read: "Can't be read",
  update_failed: 'Update failed',
  data_newer: 'Data newer than the plugin',
};

/** Runs one server command under `--json` and reads its answer, or why it was refused. */
async function ask<T>(
  paperstack: ServerCommand,
  args: string[],
  input?: string,
): Promise<Answer<T>> {
  const result = await paperstack([...args, '--json'], input);
  const said = `paperstack ${args.join(' ')}`;
  if (result.exitCode !== 0) {
    try {
      const { code, detail } = JSON.parse(result.stderr) as { code?: string; detail?: string };
      return { ok: false, code, detail: `${said}: ${detail ?? result.stderr.trim()}` };
    } catch {
      return { ok: false, code: undefined, detail: `${said}: ${result.stderr.trim()}` };
    }
  }
  try {
    return { ok: true, body: JSON.parse(result.stdout) as T };
  } catch {
    return { ok: false, code: undefined, detail: `${said} gave an answer that isn't JSON.` };
  }
}

/** The status of a plugin the server lists. */
function statusOf(plugin: ListedPlugin): PluginStatus {
  const { installed } = plugin;
  const status =
    installed !== null && installed.missingSettings.length > 0
      ? 'Needs settings'
      : (stateWords[plugin.state] ?? (installed?.enabled === true ? 'on' : 'off'));
  return { status, problems: plugin.problems };
}

/**
 * Sets up the dev stack for the plugin `pluginName`, through `paperstack` in the api container:
 * first-run setup when it isn't done, the install when the plugin isn't installed, and turning it
 * on, approving every scope it asks for, when it is off or has scopes not approved yet. A required
 * setting that is empty prints "Fill in <setting> at <settingsAddress>" and leaves it off. Answers
 * the plugin's status, or why a step was refused.
 */
export async function setUpDev(
  paperstack: ServerCommand,
  pluginName: string,
  settingsAddress: string,
  output: CommandOutput,
): Promise<{ ok: true; plugin: PluginStatus } | { ok: false; detail: string }> {
  const as = ['--as', devSignIn.email];
  let list = await ask<PluginList>(paperstack, ['plugin', 'list']);
  if (!list.ok && list.code === 'setup_not_done') {
    const setUp = await ask(
      paperstack,
      [
        'setup',
        '--organization',
        devSignIn.organization,
        '--name',
        devSignIn.name,
        '--email',
        devSignIn.email,
        '--password-stdin',
      ],
      `${devSignIn.password}\n`,
    );
    if (!setUp.ok && setUp.code !== 'setup_already_done') return setUp;
    list = await ask<PluginList>(paperstack, ['plugin', 'list']);
  }
  if (!list.ok) return list;

  let plugin = list.body.plugins.find(({ name }) => name === pluginName);
  if (plugin === undefined) {
    const unreadable = list.body.unreadable.find(({ folder }) => folder === pluginName);
    return {
      ok: true,
      plugin: { status: "Can't be read", problems: unreadable?.problems ?? [] },
    };
  }
  if (plugin.state === 'available') {
    const installed = await ask<ListedPlugin>(paperstack, [
      'plugin',
      'install',
      pluginName,
      ...as,
      '--yes',
    ]);
    if (!installed.ok) return installed;
    plugin = installed.body;
  }
  const { installed } = plugin;
  if (installed === null) return { ok: true, plugin: statusOf(plugin) };

  for (const { label } of installed.missingSettings) {
    output.out(`Fill in ${label} at ${settingsAddress}`);
  }
  const unapproved = plugin.scopes.some((scope) => !installed.approvedScopes.includes(scope));
  if (installed.missingSettings.length === 0 && (!installed.enabled || unapproved)) {
    const enabled = await ask<ListedPlugin>(paperstack, [
      'plugin',
      'enable',
      pluginName,
      ...as,
      `--approve=${plugin.scopes.join(',')}`,
    ]);
    if (!enabled.ok) return enabled;
    plugin = enabled.body;
  }
  return { ok: true, plugin: statusOf(plugin) };
}
