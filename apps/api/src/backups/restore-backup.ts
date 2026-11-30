import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { StorageProvider } from '@paperstack/storage';
import { asc } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { CommandFailure, type Terminal } from '../cli/command.js';
import { expectApiRunning, holdOffThroughDoor, restartThroughDoor } from '../cli/door-client.js';
import { takeBackupLock } from '../database/backup-lock.js';
import { organizations } from '../database/schema/index.js';
import { backupFingerprint, Secrets, type SecretsKeys } from '../secrets/secrets.js';
import { loadBackupFolders, loadSettings } from '../settings/settings.js';
import { createStorage } from '../storage/storage.module.js';
import type { MissingFile } from './backup-entries.js';
import { expectWritable, freeRoomOf, untilStopped } from './backup-folders.js';
import type { BackupManifest } from './backup-manifest.js';
import type { BackupRead } from './backup-reader.js';
import {
  filesLeftOut,
  filesNotInStorage,
  filesNotInStorageFailure,
  nameMissing,
} from './files-in-storage.js';
import { listUnnamedForDeleting, oldFilesOf } from './named-files.js';
import { leaveRestoreNote } from './restore-note.js';
import {
  backupRunning,
  differentSecretsKey,
  installNotEmpty,
  noRoom,
  type OpenedBackup,
  stopped,
} from './restore-refusals.js';
import { putFilesBack, swapIn } from './restore-swap.js';
import { makeWorkingFolder, removeLeftWorkingFolders, unpack } from './restore-unpack.js';
import {
  loadRestoredDatabase,
  type UnreadableSecrets,
  unreadableSecretsIn,
} from './restored-database.js';
import { type ChangedSetting, changedSettings } from './settings-file.js';
import { dropSideDatabase, makeSideDatabase, swapInSideDatabase } from './side-database.js';
import { emptyWaitingJobs } from './waiting-jobs.js';

/** What `restoreBackup` restored: the result `paperstack restore --json` prints (ADR 0151). */
export interface RestoreResult {
  /** The backup's name. */
  backup: string;
  /** Whether an install with data was replaced. */
  replaced: boolean;
  /** The version of PaperStack that made the backup. */
  version: string;
  counts: BackupManifest['counts'];
  /**
   * The files the backup lists as missing or damaged when it was made, then, for a backup without
   * files restored with `--allow-missing-files`, those missing from storage.
   */
  missingFiles: MissingFile[];
  unreadableSecrets: UnreadableSecrets[];
  /** The backup's settings that differ from the api's now, secrets named only. */
  changedSettings: ChangedSetting[];
}

/** What a restore needs: the api's settings, the backup, and stand-ins a test may give. */
export interface RestoreRun {
  env: NodeJS.ProcessEnv;
  /** Opens the backup (once the quick checks have passed). */
  open: () => Promise<OpenedBackup>;
  /** Where a damaged backup's bad entries are named; nowhere under `--json`. */
  terminal: Terminal | undefined;
  /** In place of the storage the settings name. */
  storage?: StorageProvider;
  /** In place of the install's queue key prefix. */
  queuePrefix?: string;
  /**
   * Confirms replacing an install with data, given its organizations' names, throwing the refusal
   * when not confirmed; without it, such an install is refused (`--replace` not given).
   */
  replace?: (organizations: string[]) => Promise<void>;
  /** Restores a backup without files, its files already in storage (`--files-in-storage`). */
  filesInStorage?: boolean;
  /** Goes on when files a backup without files lists aren't in storage (`--allow-missing-files`). */
  allowMissingFiles?: boolean;
  /** Goes ahead with a backup made under a secrets key the install doesn't have. */
  differentSecretsKey?: boolean;
  /**
   * Fires on Ctrl+C: before the swap the restore stops, changing nothing; during the swap it goes
   * on, and `cantStopNow` is called.
   */
  stop?: AbortSignal;
  cantStopNow?: () => void;
  /** In place of the free room on the backups folder's disk, in bytes. */
  backupsRoom?: number;
}

/** What `restoreBackup` answers once the restored install is swapped in. */
export interface Restored {
  result: RestoreResult;
  madeAt: string;
  missingFromStorage: MissingFile[];
  /** Lets the api restart, as it was asked to. */
  letGo: () => void;
}

/**
 * What a restore that fails puts right, each step added once it is needed and dropped once it no
 * longer is; run in the order added, each one's own failure ignored.
 */
class OnFailure {
  private readonly steps = new Map<string, () => unknown>();

  add(name: string, step: () => unknown): void {
    this.steps.set(name, step);
  }

  drop(name: string): void {
    this.steps.delete(name);
  }

  async run(): Promise<void> {
    for (const step of this.steps.values()) {
      await Promise.resolve()
        .then(step)
        .catch(() => undefined);
    }
  }
}

/**
 * Restores the whole install from a backup (ADRs 0147, 0151), with the api running: it unpacks the
 * backup into a hidden working folder of the backups folder and checks it (whole, restorable by
 * this version, made under one of this install's secrets keys) while holding the backup database
 * lock on an install with no setup done, or one with data whose replacing `run.replace` confirmed
 * (the old install's files are then noted, for those the restored database doesn't name to be
 * deleted); then holds the api off, empties Valkey's waiting jobs, builds the restored database
 * beside the install's own and puts the files back by key; then swaps the database in by name,
 * replaces the plugins and OCR languages folders whole and asks the api to restart. The api's next
 * start finishes the restore from the note left in the database. A failure before the swap
 * changes nothing (files already put back go on the "files waiting to be deleted" list); the
 * working folder is always deleted.
 * A backup without files is restored only with `run.filesInStorage`, once every file it lists is
 * found in storage (or `run.allowMissingFiles` lets it go on without those missing, noted like
 * files missing when the backup was made).
 * Before anything changes it also checks that the api can write the folders it changes and that
 * the backups folder's disk has room to unpack the backup (a file's size up front, standard input
 * as it comes). `run.stop` (Ctrl+C) stops it at any point before the swap, nothing changed; during
 * the swap it goes on, saying so through `run.cantStopNow`.
 * Once it is done the api stays held off and restarts only when `letGo` is called (or this process
 * ends), so the command prints its result before the api's container stops; it stays held off
 * until it has ended, so no request reaches the restored database before the restart.
 */
export async function restoreBackup(run: RestoreRun): Promise<Restored> {
  const { env, stop } = run;
  const settings = loadSettings(env);
  const folders = loadBackupFolders(env);
  await expectApiRunning(env);
  const lock = new pg.Client({ connectionString: settings.DATABASE_URL });
  // Cut off at the swap; anything it says then is of no use.
  lock.on('error', () => undefined);
  await lock.connect();
  let lockHeld = true;
  const letGoOfLock = async () => {
    if (!lockHeld) return;
    lockHeld = false;
    await lock.end();
  };
  const onFailure = new OnFailure();
  let working: string | undefined;
  let swapping = false;
  const goOnUnlessStopped = () => {
    if (stop?.aborted === true) throw stopped();
  };
  const onStop = () => {
    if (swapping) run.cantStopNow?.();
  };
  stop?.addEventListener('abort', onStop, { once: true });
  try {
    if (!(await takeBackupLock(lock))) throw backupRunning();
    const replaced = await mayRestoreOnto(drizzle({ client: lock }), run);
    working = await makeWorkingFolder(folders.backups);
    const { read, manifest, storage, missingFromStorage } = await checkedBackup(run, working);
    const missingFiles = [...read.missingFiles, ...missingFromStorage];
    goOnUnlessStopped();
    onFailure.add('lift the hold-off', (await holdOffThroughDoor(env)).lift);
    await emptyWaitingJobs(settings.REDIS_URL, run.queuePrefix);
    onFailure.add('drop the side database', () => dropSideDatabase(settings.DATABASE_URL));
    const side = await makeSideDatabase(settings.DATABASE_URL);
    const databaseCopy = join(working, 'database.dump');
    await loadRestoredDatabase(side, { databaseCopy, version: manifest.version }, env.PATH, stop);
    goOnUnlessStopped();
    const unreadableSecrets = await unreadableSecretsIn(side, new Secrets(settings.secretsKeys));
    const note = { backupMadeAt: manifest.madeAt, backupVersion: manifest.version, replaced };
    const oldFiles = replaced ? await oldFilesOf(drizzle({ client: lock })) : [];
    await leaveRestoreNote(side, { ...note, missingFiles }, oldFiles);
    // Named by no database until the restored one is swapped in.
    const putBack: string[] = [];
    onFailure.add('list the files put back', () => listForDeleting(settings.DATABASE_URL, putBack));
    await putFilesBack(storage, join(working, 'files'), putBack);
    goOnUnlessStopped();
    swapping = true;
    onFailure.drop('drop the side database');
    let letRestart: () => void = () => undefined;
    await swapIn(working, {
      database: async () => {
        await swapInSideDatabase(settings.DATABASE_URL, letGoOfLock);
        onFailure.drop('list the files put back');
      },
      plugins: settings.PLUGINS_PATH,
      ocrLanguages: folders.ocrLanguages,
      restart: async () => {
        letRestart = (await restartThroughDoor(env)).go;
        onFailure.add('let the api restart', letRestart);
      },
    });
    const settingsFile = await readFile(join(working, 'settings.env'), 'utf8');
    const result: RestoreResult = {
      backup: `${read.folder ?? ''}.tar`,
      replaced,
      version: manifest.version,
      counts: manifest.counts,
      missingFiles,
      unreadableSecrets,
      changedSettings: changedSettings(settingsFile, env),
    };
    // The hold-off is kept: lifted before the restart, the old api would serve the restored
    // database for a moment before its restart finishes the restore, old sessions working.
    return { result, madeAt: manifest.madeAt, missingFromStorage, letGo: letRestart };
  } catch (error) {
    await onFailure.run();
    // Ctrl+C before the swap stops whatever was under way; a question it cancelled stays so.
    if (stop?.aborted === true && !swapping && !isCancelled(error)) throw stopped();
    throw error;
  } finally {
    stop?.removeEventListener('abort', onStop);
    if (working !== undefined) await rm(working, { recursive: true, force: true });
    await letGoOfLock();
  }
}

/**
 * Checks, holding the backup database lock on the install `db` reads, that a restore may start
 * there: old working folders deleted, every folder it changes writable, and the install empty or
 * its replacing confirmed through `run.replace`. Answers whether it holds data to replace.
 */
async function mayRestoreOnto(db: NodePgDatabase, run: RestoreRun): Promise<boolean> {
  const settings = loadSettings(run.env);
  const folders = loadBackupFolders(run.env);
  await removeLeftWorkingFolders(folders.backups);
  for (const [what, folder] of [
    ['plugins folder', settings.PLUGINS_PATH],
    ['OCR languages folder', folders.ocrLanguages],
    ['backups folder', folders.backups],
  ] as const) {
    await expectWritable(what, folder, 'run the same restore again');
  }
  const names = await organizationNames(db);
  if (names.length === 0) return false;
  if (run.replace === undefined) throw installNotEmpty();
  await run.replace(names);
  return true;
}

/**
 * Opens the backup and unpacks it into `working`, checking it whole, restorable by this version
 * and made under one of the install's secrets keys; for a backup without files, that its files are
 * in the storage it answers, as `run` allows. Throws the refusal otherwise.
 */
async function checkedBackup(
  run: RestoreRun,
  working: string,
): Promise<{
  read: BackupRead;
  manifest: BackupManifest;
  storage: StorageProvider;
  missingFromStorage: MissingFile[];
}> {
  const settings = loadSettings(run.env);
  const { backups } = loadBackupFolders(run.env);
  const opened = await run.open();
  const room = run.backupsRoom ?? (await freeRoomOf(backups));
  if (opened.size !== undefined && opened.size > room) throw noRoom(backups, room, opened.size);
  if (run.stop?.aborted === true) throw stopped();
  const { read, manifest } = await unpack(untilStopped(opened.bytes, run.stop, stopped), {
    working,
    backups,
    room,
    path: run.env.PATH,
    terminal: run.terminal,
  });
  if (run.differentSecretsKey !== true && !madeUnderKeyOf(manifest, settings.secretsKeys)) {
    throw differentSecretsKey();
  }
  const storage = run.storage ?? createStorage(settings.storage);
  const missingFromStorage =
    manifest.files === 'left out' ? await filesAlreadyIn(storage, read, run) : [];
  return { read, manifest, storage, missingFromStorage };
}

/**
 * The names of the organizations of the install `db` reads: none until setup is done, so the
 * install holds data when there is one.
 */
async function organizationNames(db: NodePgDatabase): Promise<string[]> {
  const rows = await db
    .select({ name: organizations.name })
    .from(organizations)
    .orderBy(asc(organizations.createdAt), asc(organizations.id));
  return rows.map(({ name }) => name);
}

/** Puts `keys` on the "files waiting to be deleted" list of the database `databaseUrl`. */
async function listForDeleting(databaseUrl: string, keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return;
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await listUnnamedForDeleting(drizzle({ client }), keys);
  } finally {
    await client.end();
  }
}

/**
 * Checks that every file the backup without files `read` lists is in `storage`, refusing it
 * unless `run.filesInStorage` says they were put back, and stopping on any missing unless
 * `run.allowMissingFiles` (each named on `run.terminal`). Answers those missing.
 */
async function filesAlreadyIn(
  storage: StorageProvider,
  read: BackupRead,
  run: RestoreRun,
): Promise<MissingFile[]> {
  if (run.filesInStorage !== true) throw filesLeftOut();
  const missing = await filesNotInStorage(storage, read.storedFiles, 'run the same restore again');
  if (missing.length > 0 && run.allowMissingFiles !== true) {
    nameMissing(missing, run.terminal);
    throw filesNotInStorageFailure(missing.length, false);
  }
  return missing;
}

/** Whether `error` is a question cancelled (Ctrl+C at it). */
const isCancelled = (error: unknown) =>
  error instanceof CommandFailure && error.code === 'cancelled';

/** Whether the backup with `manifest` was made under the current or a previous key of `keys`. */
const madeUnderKeyOf = (manifest: BackupManifest, keys: SecretsKeys) =>
  [keys.current, ...keys.previous].some(
    (key) => backupFingerprint(key) === manifest.secretsKeyFingerprint,
  );
