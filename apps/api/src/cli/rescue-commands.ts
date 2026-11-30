import { drizzle } from 'drizzle-orm/node-postgres';
import { DatabaseRefusedError, refuseWithoutUpgrading } from '../database/database-check.js';
import { personSubject } from '../audit/person.js';
import { AuditRecorder, bySystem, onCommandLine } from '../audit/recorder.js';
import {
  findResetLinkUser,
  makeResetLink,
  resetLinkAddress,
} from '../password-resets/reset-links.js';
import { reencryptSecrets } from '../plugins/reencrypt-secrets.js';
import { Secrets } from '../secrets/secrets.js';
import { loadSettings } from '../settings/settings.js';
import { paperstackVersion } from '../version.js';
import { type Command, type CommandCall, CommandFailure, defaultPublicUrl } from './command.js';
import { reencryptSecretsCall, resetPasswordCall } from './calls.js';

// The rescue commands, `paperstack reset-password` and `paperstack reencrypt-secrets`: they talk to
// the database directly with the api's own settings, so they work with the api stopped. They print
// only to their own terminal, never to the api's log, since a printed reset link works for whoever
// reads it. Since they never upgrade the database, they first refuse one a newer PaperStack changed
// or one not yet upgraded to their version, with the same check as the api and the worker.

/** A database refused before a rescue command changed anything, in the check's own lines. */
class DatabaseRefusal extends CommandFailure {
  constructor(private readonly refusal: DatabaseRefusedError) {
    super(refusal.reason === 'newer' ? 'database_newer' : 'database_not_upgraded', refusal.message);
  }

  override get lines(): string[] {
    return this.refusal.lines;
  }
}

/** Opens the database at `databaseUrl` for a rescue command, once it is the one it understands. */
async function openDatabase(databaseUrl: string) {
  try {
    await refuseWithoutUpgrading(databaseUrl, paperstackVersion, 'command');
  } catch (error) {
    throw error instanceof DatabaseRefusedError ? new DatabaseRefusal(error) : error;
  }
  return drizzle(databaseUrl);
}

/** A command's own help: usage, one sentence, why it needs no `--as`, its flags and an example. */
function commandHelp(lines: {
  usage: string;
  sentence: string;
  as: string;
  json: string;
  example: string;
}): string[] {
  const { usage, sentence, as, json, example } = lines;
  return [
    `Usage: docker compose exec api paperstack ${usage}`,
    '',
    sentence,
    as,
    '',
    'Flags:',
    `  --json       Print ${json} as JSON`,
    '  --help, -h   Show this help',
    '',
    'Example:',
    `  docker compose exec ${example}`,
  ];
}

/**
 * Makes a reset link for the active user with the email given (matched ignoring case) and prints
 * it, as asking for one by email would, but sends no email; together with the link, it records
 * `user.reset_link_printed` by System, marked as from the command line. Nothing else changes
 * until the link is used.
 */
export const resetPassword: Command = {
  ...resetPasswordCall,
  group: 'Rescue',
  synopsis: 'reset-password <email>',
  summary: "Print a reset link for someone who can't sign in",
  help: commandHelp({
    usage: 'reset-password <email> [--json]',
    sentence:
      'Prints a reset link for the person with this email, without sending an email. It works once, for 1 hour, and this command works with the api stopped.',
    as: 'Needs no --as: it is recorded in the audit log as done by System, from the command line.',
    json: '{ "email", "link" }',
    example: 'api paperstack reset-password owner@example.com',
  }),
  run: printResetLink,
};

async function printResetLink({ words, json, env, terminal, clock }: CommandCall) {
  const email = words[0] ?? '';
  const settings = loadSettings(env);
  const db = await openDatabase(settings.DATABASE_URL);
  try {
    const user = await findResetLinkUser(db, email);
    if (!user)
      throw new CommandFailure('user_not_found', `No user with the email ${email.trim()}.`);
    if (!user.active) {
      throw new CommandFailure(
        'user_deactivated',
        `${user.email} is deactivated, so a reset link wouldn't let them in. Reactivate them first.`,
      );
    }
    const token = await db.transaction(async (tx) => {
      const made = await makeResetLink(tx, user.id, clock.now());
      await new AuditRecorder(clock).record(tx, onCommandLine(bySystem(user.organizationId)), {
        activity: 'user.reset_link_printed',
        subject: personSubject(user),
      });
      return made;
    });
    const link = resetLinkAddress(settings.publicUrl ?? defaultPublicUrl, token);
    if (json) {
      terminal.out(JSON.stringify({ email: user.email, link }));
    } else {
      terminal.out(`Reset link for ${user.email} (works once, for 1 hour):`);
      terminal.out(link);
    }
    if (settings.publicUrl === undefined) {
      // A note beside the link; under `--json` it goes with the warnings, keeping the JSON alone.
      (json ? terminal.err : terminal.out)(
        `PUBLIC_URL isn't set, so this link assumes ${defaultPublicUrl}. If you open PaperStack on another address, put that address in front of /reset-password#… instead.`,
      );
    }
    return 0;
  } finally {
    await db.$client.end();
  }
}

/**
 * Locks every plugin secret a previous key still opens again under `SECRETS_KEY`, while the api
 * runs or not, and prints how many it re-encrypted, found already current and couldn't read (plus
 * any saved meanwhile, which it left alone). Records nothing in the audit log.
 */
export const reencryptSecretsCommand: Command = {
  ...reencryptSecretsCall,
  group: 'Rescue',
  synopsis: 'reencrypt-secrets',
  summary: 'Lock every plugin secret again under SECRETS_KEY',
  help: commandHelp({
    usage: 'reencrypt-secrets [--json]',
    sentence:
      'Locks every plugin secret that a key in SECRETS_PREVIOUS_KEYS still opens again under SECRETS_KEY, so the old key can go. It works with the api running or stopped.',
    as: 'Needs no --as: it records nothing in the audit log.',
    json: '{ "reencrypted", "alreadyCurrent", "unreadable", "changedMeanwhile" }',
    example: '-T api paperstack reencrypt-secrets --json',
  }),
  run: runReencryptSecrets,
};

async function runReencryptSecrets({ json, env, terminal }: CommandCall) {
  const settings = loadSettings(env);
  const db = await openDatabase(settings.DATABASE_URL);
  try {
    const { reencrypted, alreadyCurrent, unreadable, changedMeanwhile } = await reencryptSecrets(
      db,
      new Secrets(settings.secretsKeys),
    );
    if (json) {
      terminal.out(JSON.stringify({ reencrypted, alreadyCurrent, unreadable, changedMeanwhile }));
      return 0;
    }
    const counts = `re-encrypted ${String(reencrypted)}, already current ${String(alreadyCurrent)}, can’t be read ${String(unreadable)}`;
    terminal.out(
      changedMeanwhile === 0
        ? counts
        : `${counts}, changed meanwhile ${String(changedMeanwhile)} (run it again to re-encrypt those)`,
    );
    return 0;
  } finally {
    await db.$client.end();
  }
}
