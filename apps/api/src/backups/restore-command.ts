import { type Command, type CommandCall, ErrorLineFailure } from '../cli/command.js';
import { checkCanAsk } from '../cli/plugin-changes.js';
import { newestOwnMigrationAt } from '../database/migrate.js';
import type { MissingFile } from './backup-entries.js';
import type { BackupManifest } from './backup-manifest.js';
import { notRestorable, readBackupThrough } from './backup-reader.js';
import { counted, countsText, doneWithMissing, doneWithWarning, whenText } from './backup-words.js';
import { type RestoreResult, restoreBackup } from './restore-backup.js';
import {
  damagedFailure,
  endsEarly,
  notRestorableFailure,
  openBackup,
  wrongOrganizationName,
} from './restore-refusals.js';
import { envLine } from './settings-file.js';
import { filesNotInStorage, filesNotInStorageFailure, nameMissing } from './files-in-storage.js';
import { loadSettings } from '../settings/settings.js';
import { createStorage } from '../storage/storage.module.js';
import { restoreCall } from '../cli/calls.js';

/**
 * `paperstack restore <backup>` (ADRs 0146, 0147, 0151): restores the whole install from a backup
 * onto a fresh install, asking nothing, with the api running; an install with data only with
 * `--replace`, confirmed by typing the organization's name or giving it with `--organization`. With `--check` it only reads the
 * backup once to the end and says whether it is whole and whether this PaperStack can restore it,
 * writing nothing, needing neither the api nor the database. Exit 0 done (or whole and
 * restorable), 1 not, 3 done but some version files were missing when the backup was made (or,
 * checking, whole but carrying a missing-files list).
 */
export const restore: Command = {
  ...restoreCall,
  group: 'Backup',
  synopsis: 'restore <backup>',
  summary: 'Bring a fresh install back from a backup, or --check one',
  help: [
    'Usage: docker compose exec api paperstack restore <backup> [--different-secrets-key] [--json]',
    '       docker compose exec api paperstack restore <backup> --replace [--organization <name>] [--json]',
    '       docker compose exec api paperstack restore <backup> --files-in-storage [--allow-missing-files] [--json]',
    '       docker compose exec api paperstack restore --check <backup> [--files-in-storage] [--json]',
    '',
    '<backup> is a name in the backups folder (the .tar ending may be left out), a path, or - to',
    'read the backup from standard input (add -T to docker compose exec).',
    '',
    'Restores the whole install from the backup onto a fresh install where setup has not been done,',
    'asking nothing: documents, versions, tags, fields, texts, users, the audit log, every plugin',
    'and its data, and the OCR languages. The api must be running: while restore works it answers',
    '"PaperStack is being restored", and it restarts by itself at the end. The whole backup is',
    'checked before anything changes, so a failure leaves the install as it was, and running the',
    'same restore again is safe. Everyone signs in again afterwards. Needs no --as: it is recorded',
    'in the audit log as done by System, from the command line. There is no Settings screen for',
    'backups.',
    '',
    'Restore refuses, changing nothing, a backup that is unfinished (.partial), cut off, damaged,',
    "from a newer PaperStack or made under a SECRETS_KEY this install doesn't have (unless",
    '--different-secrets-key is given), and refuses while a backup or another restore runs, when the',
    "api can't write the plugins, OCR languages or backups folder, or when the backups folder's disk",
    'lacks room to unpack the backup. Ctrl+C stops it with nothing changed, except during the few',
    'seconds it swaps the restored install in, when it goes on.',
    '',
    'On an install with data (its setup done) restore refuses unless --replace is given: then',
    "everything on the install is replaced with what the backup holds, once the organization's name",
    'is typed (make a backup first). A script gives the name with --organization "<name>"; --yes',
    "never replaces. Files of the old install the backup doesn't name are deleted soon after.",
    '',
    'A backup without files (backup --without-files) is restored only with --files-in-storage, once',
    'its files are back in the storage this install uses: every file it lists is looked for there',
    'first, and restore stops, nothing changed, on any missing. With --allow-missing-files it goes',
    'on without them, ending "Restore incomplete: N files missing" with exit 3. A file deleted for',
    'good is removed from storage, so the bucket must keep deleted files (S3 versioning or a',
    'lifecycle rule) as long as backups are kept, or an old backup without files loses them.',
    '',
    'With --check, reads the backup once to the end without restoring it and writes nothing: every',
    "entry against its checksums, the manifest's counts against what the backup holds, and the",
    'database copy is opened. It says whether this PaperStack version can restore the backup. It',
    'works with the api stopped too: docker compose run --rm api paperstack restore --check <backup>.',
    'For a backup without files it checks the file list, and with --files-in-storage also that',
    'every file it lists is in storage.',
    '',
    "Exit codes: 0 done (with --check: whole, and this version can restore it), 1 couldn't (damaged,",
    "cut off, or can't be restored by this version), 3 done, but some files were missing or damaged",
    'when the backup was made, or missing from storage with --allow-missing-files (named on the',
    'error output).',
    '',
    'Flags:',
    '  --check      Only check the backup',
    "  --replace    Replace an install with data, its organization's name typed",
    '  --organization <name>',
    "               The organization's name, confirming --replace with no terminal",
    '  --different-secrets-key',
    "               Restore a backup made under a SECRETS_KEY this install doesn't have; the",
    "               plugin secrets it can't read are named, to enter again",
    '  --files-in-storage',
    '               Restore (or check) a backup without files against the files in storage',
    '  --allow-missing-files',
    '               With --files-in-storage, restore without the files missing from storage',
    '  --json       Print { "backup", "replaced", "version", "counts", "missingFiles",',
    '               "unreadableSecrets", "changedSettings" } as JSON; with --check { "ok",',
    '               "entries", "damaged", "missingFiles", "canRestore" }: ok when whole,',
    '               canRestore when whole and this version can restore it',
    '  --help, -h   Show this help',
    '',
    'Example, restoring a backup locked with age as it is unlocked:',
    '  age -d -i key.txt paperstack-backup-….tar.age | docker compose exec -T api paperstack restore -',
  ],
  run: (call) => (call.flags.has('check') ? checkBackup(call) : restoreFrom(call)),
};

async function restoreFrom(call: CommandCall): Promise<number> {
  const { words, json, env, terminal, flags } = call;
  if (flags.has('allow-missing-files') && !flags.has('files-in-storage')) {
    throw new ErrorLineFailure(
      'wrong_usage',
      '--allow-missing-files goes with --files-in-storage.',
      2,
    );
  }
  const replace = replaceConfirmation(call);
  terminal.stopsByItself?.();
  const { result, madeAt, missingFromStorage, letGo } = await restoreBackup({
    env,
    replace,
    open: () => openBackup(words[0] ?? '', env, terminal),
    terminal: json ? undefined : terminal,
    storage: call.storage,
    queuePrefix: call.queuePrefix,
    differentSecretsKey: flags.has('different-secrets-key'),
    filesInStorage: flags.has('files-in-storage'),
    allowMissingFiles: flags.has('allow-missing-files'),
    stop: terminal.interrupted,
    cantStopNow: () => {
      terminal.err("can't stop now: swapping in the restored install");
    },
    backupsRoom: call.backupsRoom,
  });
  try {
    return printRestoreResult(call, result, madeAt, missingFromStorage);
  } finally {
    // Only now may the api restart: under `docker compose exec` that stops this command too, so
    // the real terminal lets go only as the process ends.
    if (terminal.endsProcess) terminal.endsProcess(letGo);
    else letGo();
  }
}

/** Prints what restore did: its result, and warnings for files missing; answers the exit code. */
function printRestoreResult(
  call: CommandCall,
  result: RestoreResult,
  madeAt: string,
  missingFromStorage: MissingFile[],
): number {
  const { json, terminal } = call;
  const versionFiles = result.missingFiles.filter(
    (file) => file.kind === 'version' && !missingFromStorage.includes(file),
  );
  if (json) terminal.out(JSON.stringify(result));
  else printRestored(call, result, madeAt);
  if (missingFromStorage.length > 0) {
    if (!json) {
      nameMissing(missingFromStorage, terminal);
      terminal.err(`Restore incomplete: ${counted(missingFromStorage.length, 'file')} missing.`);
    }
    return doneWithWarning;
  }
  if (versionFiles.length === 0) return 0;
  return doneWithMissing(
    json ? undefined : terminal,
    versionFiles,
    versionFiles.length === 1
      ? '1 version file was missing when the backup was made; that version is kept without its file.'
      : `${String(versionFiles.length)} version files were missing when the backup was made; those versions are kept without their files.`,
  );
}

/**
 * How `--replace` is confirmed, or nothing without it: by the organization's name given with
 * `--organization`, or typed at the terminal after a reminder to make a backup first. Refused at
 * once with no terminal to type it at and no `--organization`.
 */
function replaceConfirmation(call: CommandCall): ((names: string[]) => Promise<void>) | undefined {
  const { flags, values } = call;
  if (!flags.has('replace')) {
    if (flags.has('organization')) {
      throw new ErrorLineFailure('wrong_usage', '--organization goes with --replace.', 2);
    }
    return undefined;
  }
  checkCanAsk(
    call,
    'restore --replace asks for the organization’s name, and no terminal is attached to type it. Add --organization "<name>" to replace it.',
    'organization',
  );
  return async (names) => {
    const typed = flags.has('organization')
      ? (values.get('organization') ?? '')
      : await askForName(call, names);
    if (!names.includes(typed.trim())) throw wrongOrganizationName();
  };
}

/** Reminds to make a backup first, then asks for the organization's name (one of `names`). */
function askForName({ terminal }: CommandCall, names: string[]): Promise<string> {
  terminal.err(
    `This replaces everything on this install (${names.join(', ')}: its documents, users, plugins and audit log) with what the backup holds, and it can’t be undone.`,
  );
  terminal.err(
    'Make a backup first if you may want any of it back: docker compose exec api paperstack backup',
  );
  return terminal.ask('Type the organization’s name to replace it: ');
}

/** Tells a person what was restored, which secrets to enter again and which settings to copy. */
function printRestored({ terminal }: CommandCall, result: RestoreResult, madeAt: string): void {
  terminal.out(
    `Restored ${result.backup}, made ${whenText(madeAt)} by PaperStack ${result.version}: ${countsText(result.counts)}.`,
  );
  for (const { plugin, secrets } of result.unreadableSecrets) {
    terminal.err(
      secrets === 1
        ? `warning: 1 secret of the plugin ${plugin} can't be read: enter it again in Settings → Plugins.`
        : `warning: ${String(secrets)} secrets of the plugin ${plugin} can't be read: enter them again in Settings → Plugins.`,
    );
  }
  if (result.changedSettings.length === 0) return;
  terminal.out('');
  terminal.out(
    'These settings in the backup differ from what PaperStack has now (secrets are named, never kept):',
  );
  for (const setting of result.changedSettings) terminal.out(envLine(setting));
  terminal.out('Copy these into your .env, then docker compose up -d.');
}

async function checkBackup({
  words,
  json,
  env,
  terminal,
  flags,
  storage,
}: CommandCall): Promise<number> {
  const newestOwn = newestOwnMigrationAt();
  const { bytes } = await openBackup(words[0] ?? '', env, terminal);
  const read = await readBackupThrough(bytes, {
    path: env.PATH,
  });
  const whole = read.endsEarlyAfter === undefined;
  const cannot = whole ? notRestorable(read, newestOwn) : undefined;
  const ok = whole && read.damaged.length === 0;
  if (json) {
    const { entries, damaged, missingFiles } = read;
    const canRestore = ok && cannot === undefined;
    terminal.out(JSON.stringify({ ok, entries, damaged, missingFiles, canRestore }));
  }
  if (read.endsEarlyAfter !== undefined) throw endsEarly(read.endsEarlyAfter);
  if (!json && read.manifest !== undefined) terminal.out(summaryOf(read.manifest));
  if (!ok) throw damagedFailure(read.damaged, json ? undefined : terminal);
  if (!json) terminal.out(`Backup OK: ${entriesText(read.entries)}.`);
  if (cannot !== undefined) throw notRestorableFailure(cannot);
  if (read.manifest?.files === 'left out') {
    if (!flags.has('files-in-storage')) {
      if (!json) {
        terminal.out(
          'Its files were left out: add --files-in-storage to check that they are in storage.',
        );
      }
      return 0;
    }
    const missing = await filesNotInStorage(
      storage ?? createStorage(loadSettings(env).storage),
      read.storedFiles,
      'check the backup again',
    );
    if (missing.length > 0) {
      nameMissing(missing, json ? undefined : terminal);
      throw filesNotInStorageFailure(missing.length, true);
    }
    if (!json) {
      terminal.out(`All ${String(read.storedFiles.length)} files the backup lists are in storage.`);
    }
    return 0;
  }
  const missing = read.missingFiles.length;
  if (missing === 0) return 0;
  return doneWithMissing(
    json ? undefined : terminal,
    read.missingFiles,
    missing === 1
      ? '1 file was missing or damaged when the backup was made; missing-files.json in the backup lists it.'
      : `${String(missing)} files were missing or damaged when the backup was made; missing-files.json in the backup lists them.`,
  );
}

const entriesText = (count: number) =>
  counted(count, 'entry matches its checksum', 'entries match their checksums');

/** The one-line summary of a backup: when, by which version, and what it holds. */
const summaryOf = ({ madeAt, version, files, counts }: BackupManifest) =>
  `Backup made ${whenText(madeAt)} by PaperStack ${version}, ${files === 'included' ? 'with' : 'without'} its files: ${countsText(counts)}.`;
