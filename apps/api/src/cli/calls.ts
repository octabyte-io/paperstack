// How each `paperstack` command is called: its name, its flags and the words it takes, and the
// "is this call right?" check `runPaperstack` makes before running anything. It imports nothing, so
// the docs checks (scripts/docs/) can put every `paperstack` line of the guides through the same
// check with no running server, database or build.

/** How one command is called; its `Command` (command.ts) adds its help and how it runs. */
export interface CommandCallShape {
  name: string;
  /** The flags it takes besides `--json` and `--help`. */
  flags: readonly string[];
  /**
   * Whether it changes something, so it needs `--as <email>` to say who is acting (ADR 0089); a
   * function answers it from the flags given, for a command that changes only with some.
   */
  needsAs?: boolean | ((flags: ReadonlySet<string>) => boolean);
  /** Says what is wrong with `words` for this command, or nothing when they fit. */
  checkWords: (words: string[]) => string | undefined;
  /** Says what is wrong with the values its flags were given (each in `lists`), or nothing. */
  checkValues?: (lists: ReadonlyMap<string, readonly string[]>) => string | undefined;
}

/** `checkWords` for a command that takes no words. */
const noWords = (name: string) => (words: string[]) =>
  words.length === 0 ? undefined : `${name} takes no arguments.`;

/** `checkWords` for a `plugin` command that takes one plugin name. */
const onePlugin = (name: string) => (words: string[]) =>
  words.length === 1 ? undefined : `${name} takes one plugin name.`;

/** The folder names of a path such as `Clients/Acme`, leading and trailing `/` ignored. */
export const folderNames = (path: string) =>
  path
    .split('/')
    .map((name) => name.trim())
    .filter((name) => name !== '');

/** The flags of `plugin settings` that change something, so need `--as`. */
export const settingsChangeFlags: readonly string[] = ['set', 'reset', 'secret', 'secret-stdin'];

export const setupCall: CommandCallShape = {
  name: 'setup',
  flags: ['organization', 'name', 'email', 'password-stdin'],
  checkWords: noWords('setup'),
};

export const pluginListCall: CommandCallShape = {
  name: 'plugin list',
  flags: [],
  checkWords: noWords('plugin list'),
};

export const pluginInstallCall: CommandCallShape = {
  name: 'plugin install',
  flags: ['as', 'yes'],
  needsAs: true,
  checkWords: onePlugin('plugin install'),
};

export const pluginSettingsCall: CommandCallShape = {
  name: 'plugin settings',
  flags: ['as', ...settingsChangeFlags],
  needsAs: (flags) => settingsChangeFlags.some((flag) => flags.has(flag)),
  checkWords: onePlugin('plugin settings'),
  checkValues: (lists) => {
    if ((lists.get('secret-stdin')?.length ?? 0) > 1) {
      return '--secret-stdin reads one secret from standard input: give it once.';
    }
    const bare = lists.get('set')?.find((given) => !given.includes('='));
    return bare === undefined ? undefined : `--set ${bare} needs a value: --set ${bare}=<value>.`;
  },
};

export const pluginEnableCall: CommandCallShape = {
  name: 'plugin enable',
  flags: ['as', 'yes', 'approve'],
  needsAs: true,
  checkWords: onePlugin('plugin enable'),
};

export const pluginDisableCall: CommandCallShape = {
  name: 'plugin disable',
  flags: ['as', 'yes'],
  needsAs: true,
  checkWords: onePlugin('plugin disable'),
};

export const pluginRemoveCall: CommandCallShape = {
  name: 'plugin remove',
  flags: ['as', 'keep-data', 'delete-data', 'yes'],
  needsAs: true,
  checkWords: onePlugin('plugin remove'),
};

export const backupCall: CommandCallShape = {
  name: 'backup',
  flags: ['output', 'without-files'],
  checkWords: noWords('backup'),
  checkValues: (lists) =>
    lists.get('output')?.some((value) => value !== '-') === true
      ? '--output takes only -, for standard output.'
      : undefined,
};

export const restoreCall: CommandCallShape = {
  name: 'restore',
  flags: [
    'check',
    'replace',
    'organization',
    'different-secrets-key',
    'files-in-storage',
    'allow-missing-files',
  ],
  checkWords: (words) =>
    words.length === 0
      ? 'restore needs the backup: a name in the backups folder, a path, or - for standard input.'
      : words.length > 1
        ? 'restore takes one backup.'
        : undefined,
};

export const exportCall: CommandCallShape = {
  name: 'export',
  flags: ['as', 'organization', 'folder', 'current-only', 'output', 'keep'],
  needsAs: true,
  checkWords: (words) =>
    words.length === 0
      ? undefined
      : 'export takes no arguments: name the folder with --folder <path or id>.',
  checkValues: (lists) => {
    const organization = lists.get('organization');
    const folder = lists.get('folder');
    if ((organization === undefined) === (folder === undefined)) {
      return 'Say what to export with --organization or --folder <path or id>, one of them.';
    }
    if (organization?.some((value) => value !== '') === true) {
      return '--organization takes no value.';
    }
    if (folder !== undefined && folderNames(folder.at(-1) ?? '').length === 0) {
      return '--folder needs a folder’s path or id.';
    }
    if (lists.get('output')?.at(-1) === '') {
      return '--output needs the file to save the ZIP as, or - for standard output.';
    }
    return undefined;
  },
};

export const resetPasswordCall: CommandCallShape = {
  name: 'reset-password',
  flags: [],
  checkWords: (words) =>
    words.length === 0
      ? 'reset-password needs the email of the person to reset.'
      : words.length > 1
        ? 'reset-password takes one email.'
        : undefined,
};

export const reencryptSecretsCall: CommandCallShape = {
  name: 'reencrypt-secrets',
  flags: [],
  checkWords: noWords('reencrypt-secrets'),
};

/** Every command's call, in the order the help lists the commands. */
export const commandCalls: readonly CommandCallShape[] = [
  setupCall,
  pluginListCall,
  pluginInstallCall,
  pluginSettingsCall,
  pluginEnableCall,
  pluginDisableCall,
  pluginRemoveCall,
  backupCall,
  restoreCall,
  exportCall,
  resetPasswordCall,
  reencryptSecretsCall,
];

/** The flags that take a value, as `--as <email>` or `--as=<email>`. */
const valueFlags: ReadonlySet<string> = new Set([
  'as',
  'approve',
  'delete-data',
  'organization',
  'output',
  'folder',
  'name',
  'email',
  'set',
  'reset',
  'secret',
  'secret-stdin',
]);

/**
 * The command-line arguments split into words, flags (by name, without the dashes) and the
 * values of the flags given one (the last, and every one in `lists`); a value flag with no value
 * after it has the value ''.
 */
function split(args: readonly string[]) {
  const words: string[] = [];
  const flags = new Set<string>();
  const lists = new Map<string, string[]>();
  const give = (flag: string, value: string) => {
    lists.set(flag, [...(lists.get(flag) ?? []), value]);
  };
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at] ?? '';
    if (arg === '-h') flags.add('help');
    else if (arg.startsWith('--')) {
      const [flag = '', ...value] = arg.slice(2).split('=');
      flags.add(flag);
      if (value.length > 0) give(flag, value.join('='));
      else if (valueFlags.has(flag)) {
        const next = args[at + 1];
        // A lone `-` is a value: standard input or output.
        const given = next !== undefined && (next === '-' || !next.startsWith('-'));
        give(flag, given ? next : '');
        if (given) at += 1;
      }
    } else words.push(arg);
  }
  const last = new Map([...lists].map(([flag, given]) => [flag, given.at(-1) ?? '']));
  return { words, flags, values: last, lists };
}

/** What is wrong with how `command` was called with `words` and its flags, if anything. */
function wrongCall(
  command: CommandCallShape,
  words: string[],
  flags: ReadonlySet<string>,
  lists: ReadonlyMap<string, readonly string[]>,
  whole: boolean,
): string | undefined {
  const unknownFlag = [...flags].find((flag) => !command.flags.includes(flag));
  if (unknownFlag !== undefined) return `${command.name} has no flag --${unknownFlag}.`;
  if (!whole) return undefined;
  const wrongWords = command.checkWords(words);
  if (wrongWords !== undefined) return wrongWords;
  const wrongValues = command.checkValues?.(lists);
  if (wrongValues !== undefined) return wrongValues;
  const needsAs = typeof command.needsAs === 'function' ? command.needsAs(flags) : command.needsAs;
  if (needsAs && !lists.get('as')?.at(-1)) return 'Say who you are with --as <email>.';
  return undefined;
}

/**
 * What a `paperstack` call asks for, before anything runs: a help or the version to print, a
 * command to run with its words, flags and values, or a wrong call (exit code 2), with the help
 * shown in place of its `detail` when the result isn't wanted as JSON.
 */
export type ReadCall =
  | { kind: 'help'; of: 'overall' | 'plugin' | 'command'; name?: string; json: boolean }
  | { kind: 'version'; json: boolean }
  | {
      kind: 'wrong';
      detail: string;
      /** The help printed instead of the detail without `--json`, or none (the detail is printed). */
      shows: 'overall' | 'plugin' | undefined;
      /** The command called the wrong way, when it is one. */
      name?: string;
      json: boolean;
    }
  | {
      kind: 'run';
      name: string;
      words: string[];
      flags: ReadonlySet<string>;
      values: ReadonlyMap<string, string>;
      lists: ReadonlyMap<string, readonly string[]>;
      json: boolean;
    };

/**
 * Reads the command-line arguments `args` (after the program's name) into what they ask for. A
 * call that isn't `whole` only names a command and some of its flags (as prose does, in
 * `paperstack restore --check`): its words, flag values and `--as` aren't checked.
 */
export function readCall(args: readonly string[], whole = true): ReadCall {
  const {
    words: [name, ...rest],
    flags,
    values,
    lists,
  } = split(args);
  const json = flags.delete('json');
  const help = flags.delete('help');
  // `plugin` is the one group: its command is named by its first two words.
  const grouped = name === 'plugin';
  const [sub, ...subWords] = rest;
  const command = commandCalls.find(
    (each) => each.name === (grouped ? `plugin ${sub ?? ''}` : name),
  );
  const words = grouped ? subWords : rest;

  if (command === undefined && grouped) {
    if (help) return { kind: 'help', of: 'plugin', json };
    const detail =
      sub === undefined
        ? 'paperstack plugin needs a command, such as list.'
        : `plugin ${sub} is not a paperstack command.`;
    return { kind: 'wrong', detail, shows: 'plugin', json };
  }
  if (command === undefined) {
    if (name === undefined && help) return { kind: 'help', of: 'overall', json };
    if (name === undefined && flags.has('version') && flags.size === 1) {
      return { kind: 'version', json };
    }
    const detail =
      name === undefined ? 'paperstack needs a command.' : `${name} is not a paperstack command.`;
    return { kind: 'wrong', detail, shows: 'overall', json };
  }
  if (help) return { kind: 'help', of: 'command', name: command.name, json };
  const wrong = wrongCall(command, words, flags, lists, whole);
  if (wrong !== undefined) {
    return { kind: 'wrong', detail: wrong, shows: undefined, name: command.name, json };
  }
  return { kind: 'run', name: command.name, words, flags, values, lists, json };
}

/**
 * The "is this call right?" check: why `paperstack` would refuse the arguments `args` (after the
 * program's name) as called the wrong way, exit code 2, before running anything; or nothing when
 * the call is right. It needs no server, database or settings. With `whole` false, `args` only
 * name a command and some of its flags (see `readCall`).
 */
export function paperstackCallProblem(args: readonly string[], whole = true): string | undefined {
  const call = readCall(args, whole);
  return call.kind === 'wrong' ? call.detail : undefined;
}
