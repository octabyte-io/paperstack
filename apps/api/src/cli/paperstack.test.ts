import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runCommand } from '../testing/fake-terminal.js';

// `paperstack` itself: its help, its version and how it answers a wrong call, which need no
// database. The commands' own tests sit next to them (`reset-password.test.ts`,
// `plugin-list.test.ts`, and the re-encrypting run in `plugins/secrets-key-rotation.test.ts`).

const env = { DATABASE_URL: 'postgres://localhost/never-reached' };

const pluginHelp = [
  'Usage: docker compose exec api paperstack plugin <command> [flags]',
  '',
  'The `paperstack plugin` commands manage plugins from the server, through the running api.',
  'Same as Settings → Plugins.',
  '`plugin list`, and `plugin settings` showing settings, need no --as: they only look, and record nothing in the audit log.',
  'The commands that change something need --as <email>: an active Owner or Admin, named in the audit log.',
  '',
  'Commands:',
  '  list       List every plugin, its state and its problems',
  '  install    Install a plugin, off until it is turned on',
  '  settings   Show or change a plugin’s settings',
  '  enable     Approve a plugin’s scopes and turn it on',
  '  disable    Turn a plugin off',
  '  remove     Uninstall a plugin, keeping or deleting its data',
  '',
  'Flags:',
  '  --as <email>   Who is acting: an active Owner or Admin',
  '  --yes          Say yes to the question a change asks',
  '  --json         Print the result as JSON, exactly as the api answers it',
  '  --help, -h     Show help',
  '',
  'Example, in a script:',
  '  docker compose exec -T api paperstack plugin list --json',
  '',
  'Run `paperstack plugin <command> --help` for details.',
];

const help = [
  'Usage: docker compose exec api paperstack <command> [flags]',
  '',
  "PaperStack's server command: run it inside the api container for work on the server itself.",
  '',
  'Setup:',
  '  setup                    Create the organization and its Owner, with no setup code',
  '',
  'Plugins:',
  '  plugin list              List every plugin, its state and its problems',
  '  plugin install <name>    Install a plugin, off until it is turned on',
  '  plugin settings <name>   Show or change a plugin’s settings',
  '  plugin enable <name>     Approve a plugin’s scopes and turn it on',
  '  plugin disable <name>    Turn a plugin off',
  '  plugin remove <name>     Uninstall a plugin, keeping or deleting its data',
  '',
  'Backup:',
  '  backup                   Make one backup of the whole install',
  '  restore <backup>         Bring a fresh install back from a backup, or --check one',
  '',
  'Export:',
  '  export                   Export a folder or the whole organization into the backups folder',
  '',
  'Rescue:',
  "  reset-password <email>   Print a reset link for someone who can't sign in",
  '  reencrypt-secrets        Lock every plugin secret again under SECRETS_KEY',
  '',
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
  "  api_not_running           The api isn't running: start it, and use docker compose exec",
  "  setup_not_done            Setup isn't done yet: run paperstack setup first",
  '  wrong_usage               A wrong command or flag, or a missing --as',
  "  wrong_setting             plugin settings: a key or value the plugin's settings can't take",
  '  needs_terminal            A question with no terminal to answer it: add the flag named',
  '  cancelled                 A question answered no, a wrong name typed, or Ctrl+C at a question',
  '  interrupted               Ctrl+C: backup, restore or export stopped (each says what became of it); or stopped waiting on the api (see plugin list)',
  '  user_not_found            reset-password: no user has that email',
  '  user_deactivated          reset-password: that person is deactivated',
  '  database_newer            reset-password, reencrypt-secrets: a newer PaperStack upgraded the database',
  "  database_not_upgraded     reset-password, reencrypt-secrets: the database isn't upgraded yet; start the api",
  '  backup_running            backup, restore: another backup or a restore is running; try again later',
  '  backup_not_found          restore: no backup by that name in the backups folder, or at that path',
  '  backup_incomplete         restore: the backup ends early; copy it again',
  "  backup_damaged            restore: entries of the backup don't match its checksums",
  '  backup_newer              restore: a newer PaperStack made the backup; install that version',
  "  backup_unknown_format     restore: the backup's format is unknown to this version",
  '  install_not_empty         restore: setup is done here; add --replace to replace it',
  "  wrong_organization_name   restore --replace: that isn't the organization's name",
  "  different_secrets_key     restore: the backup's SECRETS_KEY isn't one this install has",
  '  backup_partial            restore: an unfinished backup (.partial); restore a finished one',
  "  no_room                   backup, restore: the backups folder's disk lacks room for the backup",
  "  storage_unreachable       backup, restore: the storage couldn't be reached; no backup written, nothing restored",
  "  files_not_in_storage      restore: a backup without files whose files aren't all in storage",
  "  folder_not_writable       backup, restore, export: the api can't write a folder it writes; fix its owner",
  '  folder_path_ambiguous     export: two folders you can see have that path; give its id',
  '  export_failed             export: the export failed on the server (its problem is named)',
  '  export_cancelled          export: the export was cancelled in the Exports list before it was ready',
  "  invalid_settings          The api's settings can't be read",
  "  internal_error            Something went wrong that the command didn't expect",
  '',
  "Run `paperstack <command> --help` for details. Guide: the Server guide's page 'The paperstack command'.",
];

describe('paperstack', () => {
  it.each([['--help'], ['-h']])('%s prints the grouped help on standard output', async (flag) => {
    expect(await runCommand([flag], env)).toEqual({ code: 0, out: help, err: [] });
  });

  it.each([
    ['no command', []],
    ['an unknown command', ['set-password', 'ann@example.com']],
    ['paperstack dev, which runs on the laptop instead', ['dev']],
  ])('given %s, prints the help on standard error, as a wrong call', async (_, args) => {
    expect(await runCommand(args, env)).toEqual({ code: 2, out: [], err: help });
  });

  it('--version prints the running PaperStack version', async () => {
    const { version } = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { version: string };

    expect(await runCommand(['--version'], env)).toEqual({
      code: 0,
      out: [`paperstack ${version}`],
      err: [],
    });
  });

  it('under --json, answers a wrong call with a JSON error on standard error only', async () => {
    expect(await runCommand(['dev', '--json'], env)).toEqual({
      code: 2,
      out: [],
      err: [JSON.stringify({ code: 'wrong_usage', detail: 'dev is not a paperstack command.' })],
    });
  });

  it('prints each rescue command’s help on standard output', async () => {
    expect(await runCommand(['reset-password', '--help'], env)).toEqual({
      code: 0,
      out: [
        'Usage: docker compose exec api paperstack reset-password <email> [--json]',
        '',
        'Prints a reset link for the person with this email, without sending an email. It works once, for 1 hour, and this command works with the api stopped.',
        'Needs no --as: it is recorded in the audit log as done by System, from the command line.',
        '',
        'Flags:',
        '  --json       Print { "email", "link" } as JSON',
        '  --help, -h   Show this help',
        '',
        'Example:',
        '  docker compose exec api paperstack reset-password owner@example.com',
      ],
      err: [],
    });
    expect(await runCommand(['reencrypt-secrets', '-h'], env)).toEqual({
      code: 0,
      out: [
        'Usage: docker compose exec api paperstack reencrypt-secrets [--json]',
        '',
        'Locks every plugin secret that a key in SECRETS_PREVIOUS_KEYS still opens again under SECRETS_KEY, so the old key can go. It works with the api running or stopped.',
        'Needs no --as: it records nothing in the audit log.',
        '',
        'Flags:',
        '  --json       Print { "reencrypted", "alreadyCurrent", "unreadable", "changedMeanwhile" } as JSON',
        '  --help, -h   Show this help',
        '',
        'Example:',
        '  docker compose exec -T api paperstack reencrypt-secrets --json',
      ],
      err: [],
    });
  });

  it('prints the help of the `paperstack plugin` commands on standard output', async () => {
    expect(await runCommand(['plugin', '--help'], env)).toEqual({
      code: 0,
      out: pluginHelp,
      err: [],
    });
    expect(await runCommand(['plugin', 'list', '-h'], env)).toEqual({
      code: 0,
      out: [
        'Usage: docker compose exec api paperstack plugin list [--json]',
        '',
        'Lists every plugin in the plugins folder, installed or not, with its version, state (on, off, available, kept data, can’t be read) and problems.',
        'Same as Settings → Plugins.',
        'Needs no --as: it only looks, and records nothing in the audit log.',
        '',
        'Flags:',
        '  --json       Print the list exactly as the api answers listPlugins',
        '  --help, -h   Show this help',
        '',
        'Examples:',
        '  docker compose exec api paperstack plugin list',
        '  docker compose exec -T api paperstack plugin list --json   # in a script',
      ],
      err: [],
    });
  });

  it.each([
    ['no command', ['plugin'], 'paperstack plugin needs a command, such as list.'],
    [
      'an unknown command',
      ['plugin', 'add', 'auto-tag'],
      'plugin add is not a paperstack command.',
    ],
  ])(
    'given plugin with %s, prints its help on standard error, as a wrong call',
    async (_, args, detail) => {
      expect(await runCommand(args, env)).toEqual({ code: 2, out: [], err: pluginHelp });
      expect(await runCommand([...args, '--json'], env)).toEqual({
        code: 2,
        out: [],
        err: [JSON.stringify({ code: 'wrong_usage', detail })],
      });
    },
  );

  it.each([
    [['reset-password'], 'reset-password needs the email of the person to reset.'],
    [['reset-password', 'a@example.com', 'b@example.com'], 'reset-password takes one email.'],
    [['reencrypt-secrets', 'now'], 'reencrypt-secrets takes no arguments.'],
    [['reencrypt-secrets', '--yes'], 'reencrypt-secrets has no flag --yes.'],
  ])('refuses %j as a wrong call, pointing to its help', async (args, problem) => {
    const command = args[0] ?? '';

    expect(await runCommand(args, env)).toEqual({
      code: 2,
      out: [],
      err: [`error: ${problem}`, `Run \`paperstack ${command} --help\` to see how to use it.`],
    });
    expect(await runCommand([...args, '--json'], env)).toEqual({
      code: 2,
      out: [],
      err: [JSON.stringify({ code: 'wrong_usage', detail: problem })],
    });
  });
});
