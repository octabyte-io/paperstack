// A stand-in for the server's own `paperstack` command inside the api container, for the tests: it
// answers `docker compose exec -T api paperstack …` as the real command does under `--json`, from a
// small record of what the server holds, and changes that record as setup, install and enable do.
import type { DockerResult } from './docker.js';

/** What the stand-in server holds of one plugin in its plugins folder. */
export interface ServerPlugin {
  name: string;
  scopes: string[];
  /** Fits this PaperStack; true by default. */
  fits?: boolean;
  installed?: {
    enabled: boolean;
    approvedScopes: string[];
    missingSettings?: { key: string; label: string }[];
  };
}

/** What the stand-in server holds: whether setup is done, its plugins and its unreadable folders. */
export interface ServerState {
  setUp: boolean;
  plugins: ServerPlugin[];
  unreadable?: { folder: string; problems: string[] }[];
}

/** A server set up already, with `hello` installed and on, its one scope approved. */
export const setUpServer = (): ServerState => ({
  setUp: true,
  plugins: [
    {
      name: 'hello',
      scopes: ['documents:read'],
      installed: { enabled: true, approvedScopes: ['documents:read'] },
    },
  ],
});

const answered = (body: unknown): Partial<DockerResult> => ({ stdout: JSON.stringify(body) });
const refused = (code: string, detail: string): Partial<DockerResult> => ({
  exitCode: 1,
  stderr: JSON.stringify({ code, detail }),
});

/** A plugin as the api's `getPlugin` answers it, from what the stand-in holds. */
function pluginAnswer(plugin: ServerPlugin) {
  const { installed } = plugin;
  return {
    name: plugin.name,
    displayName: plugin.name,
    scopes: plugin.scopes,
    state:
      plugin.fits === false
        ? 'doesnt_fit'
        : installed === undefined
          ? 'available'
          : installed.enabled
            ? 'enabled'
            : 'installed',
    problems: plugin.fits === false ? ['Needs another PaperStack version.'] : [],
    installed:
      installed === undefined
        ? null
        : {
            enabled: installed.enabled,
            approvedScopes: installed.approvedScopes,
            missingSettings: installed.missingSettings ?? [],
          },
  };
}

/** The value given as `--<flag>=<value>` or `--<flag> <value>` in `words`. */
function flag(words: string[], name: string): string | undefined {
  const index = words.indexOf(`--${name}`);
  if (index !== -1) return words[index + 1];
  return words.find((word) => word.startsWith(`--${name}=`))?.slice(name.length + 3);
}

/**
 * A stand-in server holding `state`: `answer` to hand to the recording Docker, `sent()` for each
 * `paperstack` command run in the api container (the words after `paperstack`), with what it was
 * given on standard input.
 */
export function paperstackServer(state: ServerState) {
  const sent: { words: string; input?: string }[] = [];

  const run = (words: string[], input: string | undefined): Partial<DockerResult> => {
    const [first, second, name] = words;
    if (first === 'setup') {
      if (state.setUp) return refused('setup_already_done', 'Setup was already completed.');
      if (input === undefined) return refused('needs_terminal', 'Pass --password-stdin.');
      state.setUp = true;
      return answered({ organization: { name: flag(words, 'organization') } });
    }
    if (first !== 'plugin') return refused('wrong_usage', `${String(first)} is not a command.`);
    if (!state.setUp) return refused('setup_not_done', "Setup isn't done yet.");
    if (second === 'list') {
      return answered({
        paperstackVersion: '0.0.0',
        plugins: state.plugins.map(pluginAnswer),
        unreadable: state.unreadable ?? [],
        kept: [],
      });
    }
    const plugin = state.plugins.find((each) => each.name === name);
    if (plugin === undefined) return refused('plugin_not_found', `No plugin ${String(name)}.`);
    if (flag(words, 'as') !== 'dev@example.com') return refused('not_allowed', 'Wrong --as.');
    if (second === 'install') {
      plugin.installed ??= { enabled: false, approvedScopes: [] };
      return answered(pluginAnswer(plugin));
    }
    if (second === 'enable' && plugin.installed !== undefined) {
      const approved = flag(words, 'approve')?.split(',') ?? [];
      if (plugin.scopes.some((scope) => !approved.includes(scope))) {
        return refused('plugin_scopes_not_approved', 'Approve the scopes it asks for.');
      }
      plugin.installed = { ...plugin.installed, enabled: true, approvedScopes: approved };
      return answered(pluginAnswer(plugin));
    }
    return refused('wrong_usage', `Can't ${String(second)} here.`);
  };

  return {
    answer: (args: string[], input?: string): Partial<DockerResult> | undefined => {
      const at = args.indexOf('paperstack');
      if (args[3] !== 'exec' || at === -1) return undefined;
      const words = args.slice(at + 1);
      sent.push({ words: words.join(' '), ...(input === undefined ? {} : { input }) });
      return run(words, input);
    },
    sent: () => sent,
  };
}
