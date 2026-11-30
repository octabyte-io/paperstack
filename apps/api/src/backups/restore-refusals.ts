import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import semver from 'semver';
import { ErrorLineFailure, HintedFailure, type Terminal } from '../cli/command.js';
import { loadBackupFolders } from '../settings/settings.js';
import { paperstackVersion } from '../version.js';
import type { BackupRead, NotRestorable } from './backup-reader.js';
import { counted, sizeText } from './backup-words.js';

// Where `paperstack restore` and `restore --check` find a backup, and how they refuse one
// (ADRs 0146, 0147, 0151): each refusal one `error:` line, then a `hint:` on a terminal.

/** A backup opened for reading: its bytes, and its size when it is a file. */
export interface OpenedBackup {
  bytes: AsyncIterable<Buffer>;
  size?: number;
}

/**
 * Opens the backup `given`: standard input for `-`, otherwise the file named so in the backups
 * folder (with or without `.tar`), or at that path. An unfinished backup (`.partial`) is refused.
 */
export async function openBackup(
  given: string,
  env: NodeJS.ProcessEnv,
  terminal: Terminal,
): Promise<OpenedBackup> {
  if (given === '-') return { bytes: terminal.stdinBytes() };
  const inFolder = given.includes('/')
    ? []
    : [given, `${given}.tar`].map((name) => join(loadBackupFolders(env).backups, name));
  const candidates = [...inFolder, given];
  for (const file of [...candidates, ...candidates.map((each) => `${each}.partial`)]) {
    const stats = await stat(file).catch(() => undefined);
    if (stats?.isFile() !== true) continue;
    if (file.endsWith('.partial')) throw backupPartial(basename(file));
    return { bytes: createReadStream(file) as AsyncIterable<Buffer>, size: stats.size };
  }
  throw new HintedFailure(
    'backup_not_found',
    `no backup named ${given} is in the backups folder, and no file has that path.`,
    'give a name in the backups folder, a path, or - to read the backup from standard input.',
  );
}

/** The file `name` is an unfinished backup, still being made or stopped partway. */
const backupPartial = (name: string) =>
  new HintedFailure(
    'backup_partial',
    `${name} is an unfinished backup: one still being made, or one that stopped partway`,
    'restore a finished backup, whose name ends in .tar.',
  );

/** The failure of a backup that ends early after the entry `after` ('' for none). */
export const endsEarly = (after: string) =>
  new HintedFailure(
    'backup_incomplete',
    after === ''
      ? 'backup ends early, before its first entry; it is incomplete'
      : `backup ends early after ${after}; it is incomplete`,
    'copy the backup again from where you keep it, then check that copy.',
  );

/** The failure of a damaged backup, each bad entry first named on `terminal` (if given). */
export function damagedFailure(
  damaged: BackupRead['damaged'],
  terminal: Terminal | undefined,
): HintedFailure {
  for (const { entry, problem } of damaged) terminal?.err(`damaged: ${entry}: ${problem}`);
  const count = damaged.length;
  return new HintedFailure(
    'backup_damaged',
    `backup is damaged (${counted(count, 'entry', 'entries')})`,
    'check another copy of this backup, or an older backup, the same way.',
  );
}

/**
 * The failure of a backup this PaperStack can't restore, for the reason `cannot`. A backup whose
 * database a newer PaperStack changed, though its manifest names no newer version, names none.
 */
export function notRestorableFailure(cannot: NotRestorable): HintedFailure {
  if (cannot.code === 'backup_unknown_format') {
    return new HintedFailure(
      cannot.code,
      `this backup has format ${String(cannot.format)}, which PaperStack ${paperstackVersion} doesn't know, so it can't restore it`,
      `install PaperStack ${cannot.version} or newer to restore it.`,
    );
  }
  if (!semver.gt(cannot.version, paperstackVersion)) {
    return new HintedFailure(
      cannot.code,
      `this backup's database was upgraded by a PaperStack newer than this one (${paperstackVersion}), so this one can't restore it`,
      'restore it with the PaperStack that made it, or a newer one.',
    );
  }
  return new HintedFailure(
    cannot.code,
    `this backup was made by PaperStack ${cannot.version}, newer than this one (${paperstackVersion}), so this one can't restore it`,
    `install PaperStack ${cannot.version} or newer to restore it.`,
  );
}

/** Another backup or a restore holds the backup database lock. */
export const backupRunning = () =>
  new HintedFailure(
    'backup_running',
    "another backup or a restore is running, so this restore can't start",
    'run the same restore again once it has ended.',
  );

/** The install restore was asked to restore onto already has data. */
export const installNotEmpty = () =>
  new HintedFailure(
    'install_not_empty',
    "this install already has data (its setup is done), so restore won't overwrite it",
    'to replace everything on it with the backup, run the same restore with --replace.',
  );

/** The organization's name typed (or given with `--organization`) to confirm `--replace` is wrong. */
export const wrongOrganizationName = () =>
  new HintedFailure(
    'wrong_organization_name',
    "that isn't the name of this install's organization, so nothing was replaced",
    'type the organization’s name exactly as PaperStack shows it, upper and lower case alike.',
  );

/** The backup was made under a secrets key this install doesn't have. */
export const differentSecretsKey = () =>
  new HintedFailure(
    'different_secrets_key',
    "this backup was made with a SECRETS_KEY this install doesn't have, so its plugin secrets couldn't be read",
    "put the backup's SECRETS_KEY in SECRETS_PREVIOUS_KEYS, restart the api (docker compose up -d), run this restore again, then run paperstack reencrypt-secrets.",
  );

const freeUpRoom = 'free up room on its disk, then run the same restore again.';

/** The backups folder `folder` has `free` bytes, less than the backup's `size`. */
export const noRoom = (folder: string, free: number, size: number) =>
  new HintedFailure(
    'no_room',
    `the backups folder ${folder} has ${sizeText(free)} free, too little to unpack this backup (${sizeText(size)})`,
    freeUpRoom,
  );

/** The backups folder `folder` filled while the backup was unpacked into it. */
export const ranOutOfRoom = (folder: string) =>
  new HintedFailure(
    'no_room',
    `the backups folder ${folder} ran out of room while unpacking the backup; nothing was changed`,
    freeUpRoom,
  );

/** Ctrl+C before the swap: the restore stopped, its working folder gone and the api let go. */
export const stopped = () => new ErrorLineFailure('interrupted', 'stopped; nothing was changed');
