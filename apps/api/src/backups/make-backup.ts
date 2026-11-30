import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { StorageProvider } from '@paperstack/storage';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { organizationSubject } from '../audit/organization-subject.js';
import { AuditRecorder, bySystem, onCommandLine } from '../audit/recorder.js';
import { ErrorLineFailure, HintedFailure } from '../cli/command.js';
import type { Clock } from '../clock/clock.js';
import { takeBackupLock } from '../database/backup-lock.js';
import { backupFingerprint } from '../secrets/secrets.js';
import { loadBackupFolders, loadSettings } from '../settings/settings.js';
import { createStorage } from '../storage/storage.module.js';
import { paperstackVersion } from '../version.js';
import {
  folderEntries,
  folderItems,
  type MissingFile,
  StorageUnreachableError,
  storedFileEntries,
  summed,
  textEntry,
} from './backup-entries.js';
import { expectWritable, freeRoomOf, isOutOfRoom, untilStopped } from './backup-folders.js';
import { type BackupManifest, backupFormat, type StoredFile } from './backup-manifest.js';
import {
  type BackupPicture,
  type DatabaseCounts,
  type NamedFile,
  readBackupPicture,
} from './backup-picture.js';
import { type Progress, type ProgressStep, progressOn } from './backup-progress.js';
import { sizeText } from './backup-words.js';
import { copyDatabase } from './database-copy.js';
import { settingsFile } from './settings-file.js';
import { type TarEntry, tarBytes } from './tar.js';

/** What a backup holds, counted: the database copy's counts and the OCR language files. */
type BackupCounts = DatabaseCounts & { ocrLanguageFiles: number };

/** What `makeBackup` made: the result `paperstack backup --json` prints (ADR 0151). */
export interface BackupResult {
  /** The backup's file name, in the backups folder (or the name it carries on standard output). */
  file: string;
  bytes: number;
  format: number;
  version: string;
  madeAt: string;
  /** Whether the stored files are in the backup, or left out (`--without-files`). */
  files: FilesMark;
  counts: BackupCounts;
  missingFiles: MissingFile[];
}

/** What a backup needs: the api's settings, and stand-ins a test may give. */
export interface BackupRun {
  env: NodeJS.ProcessEnv;
  clock: Clock;
  /**
   * Leaves the stored files out (ADR 0146), listing each in `stored-files.json` in their place:
   * for installs whose storage is kept safe another way.
   */
  withoutFiles?: boolean;
  /** In place of the storage the settings name: say, one a test pauses. */
  storage?: StorageProvider;
  /** Told each missing or damaged file as the copy finds it. */
  onMissing: (missing: MissingFile) => void;
  /** Where the backup goes in place of a file in the backups folder: standard output. */
  output?: Writable;
  /** Where its progress is shown: the terminal a person is at, or nowhere. */
  progress?: Progress;
  /** Fires on Ctrl+C: the backup stops, writing none. */
  stop?: AbortSignal;
  /** In place of the free room on the backups folder's disk, in bytes. */
  backupsRoom?: number;
}

/** Whether a backup holds the stored files, as its manifest says it. */
type FilesMark = BackupManifest['files'];

/** What to run once the cause of a refusal is fixed. */
const runAgain = 'run the backup again';

/** Another backup or a restore holds the backup database lock. */
const backupRunning = () =>
  new ErrorLineFailure(
    'backup_running',
    'another backup or a restore is running; try again once it has ended.',
  );

/** The backups folder `folder` has `free` bytes, less than the backup's estimated `size`. */
const noRoom = (folder: string, free: number, size: number) =>
  new HintedFailure(
    'no_room',
    `the backups folder ${folder} has ${sizeText(free)} free, too little for this backup (about ${sizeText(size)})`,
    `free up room on its disk, or send the backup elsewhere with --output -, then ${runAgain}.`,
  );

/** The disk of the backups folder `folder` filled while the backup was written. */
const ranOutOfRoom = (folder: string) =>
  new HintedFailure(
    'no_room',
    `the backups folder ${folder} ran out of room while the backup was written; no backup written`,
    `free up room on its disk, then ${runAgain}.`,
  );

/** Storage failed, saying `why`, while the backup copied its files. */
const storageUnreachable = (why: string) =>
  new HintedFailure(
    'storage_unreachable',
    `the storage couldn't be reached while its files were copied (${why}); no backup written`,
    `check that the storage is up and the api reaches it, then ${runAgain}.`,
  );

/** Ctrl+C: the backup stopped, its `.partial` deleted. */
const stopped = () => new ErrorLineFailure('interrupted', 'stopped; no backup written');

/** `at` as the backup's name has it: `YYYY-MM-DD-HHMMSS`, UTC. */
const stampOf = (at: Date) =>
  at
    .toISOString()
    .replace(/\.\d{3}Z$/, '')
    .replace('T', '-')
    .replaceAll(':', '');

/** About how many bytes one file takes in `stored-files.json`, at most. */
const listedFileBytes = 1024;

/** The bytes a tar entry of a file of `size` bytes takes: its header, and its body in blocks. */
const tarFileBytes = (size: number) => 512 + Math.ceil(size / 512) * 512;

/**
 * About how many bytes the backup of a database copy of `databaseBytes`, the stored files
 * `picture` names and the folder items `items` takes: exact for the copy, the version files (whose
 * bytes the database knows) and the folders, with room to spare for each entry's header and for
 * the manifest, settings and lists. Thumbnails and logos, whose bytes the database doesn't know,
 * count as their headers only. Without files (`files` left out), the stored files count as their list.
 */
function estimateOf(
  databaseBytes: number,
  picture: BackupPicture,
  items: readonly { size: number }[],
  files: FilesMark,
): number {
  const perStoredFile = tarFileBytes(0) + 512 + 128;
  const fourTexts = 4 * tarFileBytes(4096);
  const storedFiles =
    files === 'included'
      ? picture.counts.versionFileBytes + picture.files.length * perStoredFile
      : tarFileBytes(picture.files.length * listedFileBytes);
  return (
    tarFileBytes(databaseBytes) +
    storedFiles +
    items.reduce((sum, item) => sum + tarFileBytes(item.size), 0) +
    fourTexts +
    1024
  );
}

/**
 * Makes one backup of the whole install into the backups folder (ADRs 0129, 0135, 0151): holding
 * the backup database lock throughout, it takes the database copy first, then copies exactly the
 * files that copy names, read by key, then the plugins and OCR languages folders, the settings
 * without secrets, the missing-files list and the checksums, into one plain tar written as
 * `.partial` and renamed once complete (or streamed to `run.output`). It then records "Backup
 * made" by System, from the command line, in each organization's log. Without files
 * (`run.withoutFiles`, ADR 0146) it reads no stored file: it lists each one in their place.
 * Before writing the tar it checks that the api can write the backups folder (where the database
 * copy is made) and that the folder's disk has room for the backup's size estimate, shown on
 * `run.progress` with each step; streamed to `run.output`, it needs no backups folder at all. A disk that fills anyway, storage that fails partway and Ctrl+C
 * (`run.stop`) each stop it with the `.partial` deleted, so no backup is written.
 */
export async function makeBackup(run: BackupRun): Promise<BackupResult> {
  const settings = loadSettings(run.env);
  const folders = loadBackupFolders(run.env);
  const storage = run.storage ?? createStorage(settings.storage);
  const progress = run.progress ?? progressOn(undefined);
  const { stop, output } = run;
  const goOnUnlessStopped = () => {
    if (stop?.aborted === true) throw stopped();
  };
  if (output === undefined) await expectWritable('backups folder', folders.backups, runAgain);
  const lock = new pg.Client({ connectionString: settings.DATABASE_URL });
  await lock.connect();
  // Sent to standard output, the backup never needs the backups folder: the database copy is made
  // in a private folder of its own, so a full or unwritable backups folder can't stop it.
  const copyFolder =
    output === undefined ? folders.backups : await mkdtemp(join(tmpdir(), 'paperstack-backup-'));
  const madeAt = run.clock.now();
  const files: FilesMark = run.withoutFiles === true ? 'left out' : 'included';
  const name = `paperstack-backup-${stampOf(madeAt)}-v${paperstackVersion}${files === 'left out' ? '-without-files' : ''}`;
  const file = `${name}.tar`;
  const partial = join(folders.backups, `${file}.partial`);
  const databaseCopy = join(copyFolder, `.${name}.database.partial`);
  try {
    if (!(await takeBackupLock(lock))) throw backupRunning();
    goOnUnlessStopped();
    const copying = progress.step('the database');
    const picture = await copyAtOneMoment(settings.DATABASE_URL, databaseCopy, run.env.PATH, {
      onBytes: copying.add,
      stop,
    });
    copying.done();
    goOnUnlessStopped();
    const pluginItems = await folderItems(settings.PLUGINS_PATH);
    const ocrItems = await folderItems(folders.ocrLanguages);
    const folderFiles = [...pluginItems, ...ocrItems].filter(({ kind }) => kind === 'file');
    const databaseBytes = (await stat(databaseCopy)).size;
    const estimate = estimateOf(databaseBytes, picture, [...pluginItems, ...ocrItems], files);
    // Standard output has no room to check.
    let room = Number.POSITIVE_INFINITY;
    if (output === undefined) {
      room = run.backupsRoom ?? (await freeRoomOf(folders.backups));
      progress.note(
        `Backup size: about ${sizeText(estimate)}; the backups folder has ${sizeText(room)} free.`,
      );
      if (room < estimate) throw noRoom(folders.backups, room, estimate);
    } else {
      progress.note(`Backup size: about ${sizeText(estimate)}, sent to standard output.`);
    }
    const counts: BackupCounts = {
      ...picture.counts,
      ocrLanguageFiles: ocrItems.filter(({ kind }) => kind === 'file').length,
    };
    const manifest = {
      format: backupFormat,
      version: paperstackVersion,
      madeAt: madeAt.toISOString(),
      newestCoreMigrationAt: picture.newestCoreMigrationAt ?? null,
      storage: settings.storage.provider,
      files,
      counts,
      secretsKeyFingerprint: backupFingerprint(settings.secretsKeys.current),
    };
    const missingFiles: MissingFile[] = [];
    const sums: string[] = [];
    const inTar = (path: string) => path.slice(name.length + 1);
    async function* entries(): AsyncGenerator<TarEntry> {
      yield { kind: 'folder', path: name, mode: 0o700, modifiedAt: madeAt };
      yield* summed(
        (async function* () {
          yield textEntry(
            `${name}/manifest.json`,
            `${JSON.stringify(manifest, null, 2)}\n`,
            madeAt,
          );
          yield {
            kind: 'file',
            path: `${name}/database.dump`,
            size: databaseBytes,
            mode: 0o600,
            modifiedAt: madeAt,
            body: createReadStream(databaseCopy),
          };
          if (files === 'left out') {
            yield textEntry(
              `${name}/stored-files.json`,
              `${JSON.stringify(picture.files.map(listed), null, 2)}\n`,
              madeAt,
            );
          } else {
            const storedStep = progress.step('stored files', picture.files.length);
            for await (const entry of storedFileEntries(
              storage,
              picture.files,
              name,
              madeAt,
              (missing) => {
                missingFiles.push(missing);
                run.onMissing(missing);
              },
            )) {
              yield countedIn(storedStep, entry);
            }
            storedStep.done();
          }
          const foldersStep = progress.step(
            'the plugins and OCR languages folders',
            folderFiles.length,
          );
          for (const entry of folderEntries(
            settings.PLUGINS_PATH,
            pluginItems,
            `${name}/plugins`,
          )) {
            yield countedIn(foldersStep, entry);
          }
          for (const entry of folderEntries(
            folders.ocrLanguages,
            ocrItems,
            `${name}/ocr-languages`,
          )) {
            yield countedIn(foldersStep, entry);
          }
          foldersStep.done();
          yield textEntry(
            `${name}/settings.env`,
            settingsFile(run.env, paperstackVersion, madeAt),
            madeAt,
          );
          yield textEntry(
            `${name}/missing-files.json`,
            `${JSON.stringify(missingFiles, null, 2)}\n`,
            madeAt,
          );
        })(),
        (path, sha256) => sums.push(`${sha256}  ${inTar(path)}`),
      );
      yield textEntry(`${name}/checksums.sha256`, `${sums.join('\n')}\n`, madeAt);
    }
    let bytes = 0;
    // The disk is taken to be full once the backup outgrows the room it had.
    async function* written(tar: AsyncIterable<Buffer>) {
      for await (const chunk of tar) {
        bytes += chunk.length;
        if (bytes > room) throw ranOutOfRoom(folders.backups);
        yield chunk;
      }
    }
    const tar = Readable.from(written(untilStopped(tarBytes(entries()), stop, stopped)));
    if (output === undefined) {
      await pipeline(tar, createWriteStream(partial, { flags: 'wx', mode: 0o600 }));
      await rename(partial, join(folders.backups, file));
    } else {
      // Standard output belongs to the process, so it is left open.
      await pipeline(tar, output, { end: false });
    }
    await recordBackupMade(lock, run.clock, picture.organizationIds, {
      file,
      bytes,
      files,
      missingFiles: missingFiles.length,
    });
    return {
      file,
      bytes,
      format: backupFormat,
      version: paperstackVersion,
      madeAt: madeAt.toISOString(),
      files,
      counts,
      missingFiles,
    };
  } catch (error) {
    throw stop?.aborted === true ? stopped() : refusalFor(error, folders.backups);
  } finally {
    await rm(databaseCopy, { force: true });
    if (output === undefined) await rm(partial, { force: true });
    else await rm(copyFolder, { recursive: true, force: true });
    await lock.end();
  }
}

/** `file` as `stored-files.json` lists it: a thumbnail's or logo's SHA-256 the database doesn't know. */
const listed = (file: NamedFile): StoredFile =>
  file.kind === 'version' ? file : { ...file, sha256: null };

/** The refusal a failure partway through a backup into `backups` comes to, or itself. */
function refusalFor(error: unknown, backups: string): unknown {
  if (isOutOfRoom(error)) return ranOutOfRoom(backups);
  if (error instanceof StorageUnreachableError) return storageUnreachable(error.message);
  return error;
}

/** `entry`, a file's bytes and end counted by `step`. */
function countedIn(step: ProgressStep, entry: TarEntry): TarEntry {
  if (entry.kind === 'folder') return entry;
  const { body } = entry;
  return {
    ...entry,
    body: (async function* () {
      for await (const chunk of body) {
        step.add(chunk.length);
        yield chunk;
      }
      step.fileDone();
    })(),
  };
}

/**
 * Makes the database copy into `databaseCopy` and reads the backup's picture at that same moment:
 * both inside one read-only transaction whose snapshot `pg_dump` shares. `copying` counts the
 * copy's bytes and stops it on Ctrl+C.
 */
async function copyAtOneMoment(
  databaseUrl: string,
  databaseCopy: string,
  path: string | undefined,
  copying: Parameters<typeof copyDatabase>[4],
): Promise<BackupPicture> {
  const moment = new pg.Client({ connectionString: databaseUrl });
  await moment.connect();
  try {
    await moment.query('begin isolation level repeatable read read only');
    const { rows } = await moment.query<{ snapshot: string }>(
      'select pg_export_snapshot() as snapshot',
    );
    const picture = await readBackupPicture(drizzle({ client: moment }));
    await copyDatabase(databaseUrl, rows[0]?.snapshot ?? '', databaseCopy, path, copying);
    await moment.query('commit');
    return picture;
  } finally {
    await moment.end();
  }
}

/** Records "Backup made" by System, from the command line, in each organization's log. */
async function recordBackupMade(
  client: pg.Client,
  clock: Clock,
  organizationIds: readonly string[],
  details: Record<string, unknown>,
): Promise<void> {
  const recorder = new AuditRecorder(clock);
  await drizzle({ client }).transaction(async (tx) => {
    for (const organizationId of organizationIds) {
      await recorder.record(tx, onCommandLine(bySystem(organizationId)), {
        activity: 'organization.backup_made',
        subject: await organizationSubject(tx, organizationId),
        details,
      });
    }
  });
}
