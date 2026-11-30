import type { StorageProvider } from '@paperstack/storage';
import { backup } from '../backups/backup-command.js';
import { restore } from '../backups/restore-command.js';
import { Clock } from '../clock/clock.js';
import { describeError } from '../database/describe-error.js';
import { InvalidSettingsError } from '../settings/settings.js';
import { paperstackVersion } from '../version.js';
import { readCall } from './calls.js';
import { exportCommand } from './export-command.js';
import { cancelledOnCtrlC, type Command, CommandFailure, type Terminal } from './command.js';
import { pluginGroupHelp, pluginList } from './plugin-commands.js';
import { pluginDisable } from './plugin-disable.js';
import { pluginEnable } from './plugin-enable.js';
import { pluginInstall } from './plugin-install.js';
import { pluginRemove } from './plugin-remove.js';
import { pluginSettings } from './plugin-settings.js';
import { reencryptSecretsCommand, resetPassword } from './rescue-commands.js';
import { setup } from './setup.js';

// `paperstack`, the server's one command (ADR 0097): whoever runs the server runs it in the api's
// container, with the api's own settings. Everything it does is reached through `runPaperstack`;
// the program's entry point (`main.ts`) only wires it to the real process.

/** Every command, in the order the help lists them within their group. */
const commands: readonly Command[] = [
  setup,
  pluginList,
  pluginInstall,
  pluginSettings,
  pluginEnable,
  pluginDisable,
  pluginRemove,
  backup,
  restore,
  exportCommand,
  resetPassword,
  reencryptSecretsCommand,
];

const groups = ['Setup', 'Plugins', 'Backup', 'Export', 'Rescue'] as const;

/** A group the overall help lists commands under. */
export type CommandGroup = (typeof groups)[number];

/**
 * The codes only the command gives, never the api: a `--json` failure carries one as its `code`.
 * The Server guide's page "The paperstack command" lists them too.
 */
const commandLineCodes: readonly [code: string, meaning: string][] = [
  ['api_not_running', "The api isn't running: start it, and use docker compose exec"],
  ['setup_not_done', "Setup isn't done yet: run paperstack setup first"],
  ['wrong_usage', 'A wrong command or flag, or a missing --as'],
  ['wrong_setting', "plugin settings: a key or value the plugin's settings can't take"],
  ['needs_terminal', 'A question with no terminal to answer it: add the flag named'],
  ['cancelled', 'A question answered no, a wrong name typed, or Ctrl+C at a question'],
  [
    'interrupted',
    'Ctrl+C: backup, restore or export stopped (each says what became of it); or stopped waiting on the api (see plugin list)',
  ],
  ['user_not_found', 'reset-password: no user has that email'],
  ['user_deactivated', 'reset-password: that person is deactivated'],
  ['database_newer', 'reset-password, reencrypt-secrets: a newer PaperStack upgraded the database'],
  [
    'database_not_upgraded',
    "reset-password, reencrypt-secrets: the database isn't upgraded yet; start the api",
  ],
  ['backup_running', 'backup, restore: another backup or a restore is running; try again later'],
  ['backup_not_found', 'restore: no backup by that name in the backups folder, or at that path'],
  ['backup_incomplete', 'restore: the backup ends early; copy it again'],
  ['backup_damaged', "restore: entries of the backup don't match its checksums"],
  ['backup_newer', 'restore: a newer PaperStack made the backup; install that version'],
  ['backup_unknown_format', "restore: the backup's format is unknown to this version"],
  ['install_not_empty', 'restore: setup is done here; add --replace to replace it'],
  ['wrong_organization_name', "restore --replace: that isn't the organization's name"],
  ['different_secrets_key', "restore: the backup's SECRETS_KEY isn't one this install has"],
  ['backup_partial', 'restore: an unfinished backup (.partial); restore a finished one'],
  ['no_room', "backup, restore: the backups folder's disk lacks room for the backup"],
  [
    'storage_unreachable',
    "backup, restore: the storage couldn't be reached; no backup written, nothing restored",
  ],
  ['files_not_in_storage', "restore: a backup without files whose files aren't all in storage"],
  [
    'folder_not_writable',
    "backup, restore, export: the api can't write a folder it writes; fix its owner",
  ],
  ['folder_path_ambiguous', 'export: two folders you can see have that path; give its id'],
  ['export_failed', 'export: the export failed on the server (its problem is named)'],
  ['export_cancelled', 'export: the export was cancelled in the Exports list before it was ready'],
  ['invalid_settings', "The api's settings can't be read"],
  ['internal_error', "Something went wrong that the command didn't expect"],
];

/** How wide the code column of the overall help is. */
const codeWidth = Math.max(...commandLineCodes.map(([code]) => code.length)) + 3;

/** The help of `paperstack plugin`, the one group of commands. */
const pluginHelp = () => pluginGroupHelp(commands.filter(({ group }) => group === 'Plugins'));

/** The overall help, listing each group that has a command. */
function overallHelp(): string[] {
  const width = Math.max(...commands.map(({ synopsis }) => synopsis.length)) + 3;
  const listed = groups.flatMap((group) => {
    const inGroup = commands.filter((command) => command.group === group);
    if (inGroup.length === 0) return [];
    return [
      `${group}:`,
      ...inGroup.map(({ synopsis, summary }) => `  ${synopsis.padEnd(width)}${summary}`),
      '',
    ];
  });
  return [
    'Usage: docker compose exec api paperstack <command> [flags]',
    '',
    "PaperStack's server command: run it inside the api container for work on the server itself.",
    '',
    ...listed,
    'Flags:',
    '  --as <email>   Who is acting: an active Owner or Admin',
    '  --yes          Say yes to the question a change asks',
    '  --json         Print the result as JSON, for scripts',
    '  --help, -h     Show help',
    '',
    "Exit codes: 0 done or already so, 1 couldn't, 2 called the wrong way or needs a terminal,",
    '3 done with a warning (a backup or export with files missing or damaged).',
    '',
    "Codes only the command gives (besides the api's own), as the code under --json:",
    ...commandLineCodes.map(([code, meaning]) => `  ${code.padEnd(codeWidth)}${meaning}`),
    '',
    "Run `paperstack <command> --help` for details. Guide: the Server guide's page 'The paperstack command'.",
  ];
}

/**
 * Runs `paperstack` with the command-line arguments `args` (after the program's name) and the
 * settings in `env`, on `terminal`, and answers the exit code: 0 when it worked, 1 when it
 * couldn't, 2 when it was called the wrong way, 3 when it worked with a warning. Tests may give a
 * `clock` and a `storage` in place of the real ones. Results go to standard output, problems to
 * standard error; under `--json` a failure is JSON on standard error alone (`{ code, detail }`, or the api's own error body).
 */
export async function runPaperstack(
  args: string[],
  env: NodeJS.ProcessEnv,
  terminal: Terminal,
  {
    clock = new Clock(),
    storage,
    queuePrefix,
    backupsRoom,
  }: {
    clock?: Clock;
    storage?: StorageProvider;
    queuePrefix?: string;
    backupsRoom?: number;
  } = {},
): Promise<number> {
  const call = readCall(args);
  const fail = (failure: CommandFailure) => {
    if (call.json) terminal.err(JSON.stringify(failure.json));
    else for (const line of failure.lines) terminal.err(line);
    return failure.exitCode;
  };

  if (call.kind === 'help') {
    const command = commands.find(({ name }) => name === call.name);
    if (call.of === 'command' && command !== undefined) return print(terminal.out, command.help);
    return print(terminal.out, call.of === 'plugin' ? pluginHelp() : overallHelp());
  }
  if (call.kind === 'version') {
    terminal.out(`paperstack ${paperstackVersion}`);
    return 0;
  }
  if (call.kind === 'wrong') {
    if (call.json) return fail(new CommandFailure('wrong_usage', call.detail, 2));
    if (call.shows !== undefined) {
      return print(terminal.err, call.shows === 'plugin' ? pluginHelp() : overallHelp(), 2);
    }
    terminal.err(`error: ${call.detail}`);
    terminal.err(`Run \`paperstack ${call.name ?? ''} --help\` to see how to use it.`);
    return 2;
  }
  const { words, flags, values, lists, json } = call;
  const command = commands.find(({ name }) => name === call.name);
  if (command === undefined) {
    return fail(new CommandFailure('internal_error', `${call.name} has no way to run.`));
  }
  try {
    return await command.run({
      words,
      flags,
      values,
      lists,
      json,
      env,
      terminal: cancelledOnCtrlC(terminal),
      clock,
      storage,
      queuePrefix,
      backupsRoom,
    });
  } catch (error) {
    return fail(
      error instanceof CommandFailure
        ? error
        : error instanceof InvalidSettingsError
          ? new CommandFailure('invalid_settings', error.message)
          : new CommandFailure('internal_error', describeError(error)),
    );
  }
}

/** Prints `lines` with `line`, answering `code`. */
function print(line: (text: string) => void, lines: string[], code = 0): number {
  for (const text of lines) line(text);
  return code;
}
