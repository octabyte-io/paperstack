import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import type { MissingFile } from './backup-entries.js';
import {
  anyManifest,
  type BackupManifest,
  backupFormat,
  manifestSchema,
  missingFilesSchema,
  type StoredFile,
  storedFilesSchema,
} from './backup-manifest.js';
import { type DatabaseCopyOpener, openDatabaseCopy } from './database-copy.js';
import { readTar, TarEndedEarlyError, TarHeaderError } from './tar-reader.js';

// Reading a backup to the end and checking it (ADRs 0146, 0147): what `paperstack restore --check`
// reports, and the checks `paperstack restore` makes before it changes anything.

/** One bad entry of a backup: its path inside the backup's folder, and what is wrong with it. */
interface DamagedEntry {
  entry: string;
  problem: string;
}

/** What reading a backup to the end found. */
export interface BackupRead {
  /** Its manifest, when it is of this format and readable. */
  manifest: BackupManifest | undefined;
  /** The name of its one top folder (the backup's own name), when it has any entry. */
  folder: string | undefined;
  /** Its format number and the version that made it, when its manifest says them. */
  madeBy: { format: number; version: string } | undefined;
  /** How many of its files match their checksums. */
  entries: number;
  /** Every bad entry, by path. */
  damaged: DamagedEntry[];
  /** When it ends early: the last entry read whole ('' when none was). */
  endsEarlyAfter: string | undefined;
  /** The files it lists as missing or damaged when it was made. */
  missingFiles: MissingFile[];
  /** The stored files a backup without files lists in their place; empty for a backup with files. */
  storedFiles: StoredFile[];
}

/** What a backup's reader is given: where `pg_restore` is, and what to do with each file. */
interface ReadOptions {
  /** The command's own `PATH`, where `pg_restore` is found. */
  path: string | undefined;
  /**
   * Given each file of the backup (its path inside the backup's folder) while it is read, to keep
   * it (restore unpacks it); its bytes must be read through. By default they are only checked.
   */
  keep?: (entry: string, body: AsyncIterable<Buffer>) => Promise<void>;
}

/** The files read whole into memory as well as checked: the backup's own lists. */
const listFiles = new Set([
  'manifest.json',
  'missing-files.json',
  'checksums.sha256',
  'stored-files.json',
]);

/** The files a backup of this format always holds (a backup without files, its list too). */
const formatFiles = [
  'manifest.json',
  'database.dump',
  'settings.env',
  'missing-files.json',
  'checksums.sha256',
];

/** A file read from the backup: its SHA-256 and size. */
interface ReadFile {
  sha256: string;
  size: number;
}

/**
 * Reads the backup whose bytes `bytes` gives once to the end, never writing anything (ADR 0146):
 * every file is checked against `checksums.sha256` both ways, the manifest's counts against what
 * the backup holds, and the database copy is opened with `pg_restore --list` as it streams past.
 * A cut-off backup is told by `endsEarlyAfter`; a damaged one is still read to the end.
 */
export async function readBackupThrough(
  bytes: AsyncIterable<Buffer>,
  { path, keep = drain }: ReadOptions,
): Promise<BackupRead> {
  const files = new Map<string, ReadFile>();
  const lists = new Map<string, Buffer>();
  const damaged = new Map<string, string>();
  const damage = (entry: string, problem: string) => {
    if (!damaged.has(entry)) damaged.set(entry, problem);
  };
  let top: string | undefined;
  let last = '';
  let endsEarlyAfter: string | undefined;
  let unreadable = false;
  try {
    for await (const entry of readTar(bytes)) {
      top ??= entry.kind === 'folder' ? entry.path : (entry.path.split('/')[0] ?? '');
      const inside = entry.path.startsWith(`${top}/`) ? entry.path.slice(top.length + 1) : '';
      if (entry.path === top) continue;
      if (inside === '') damage(entry.path, "it is outside the backup's folder");
      if (entry.kind === 'file' && inside !== '') {
        if (files.has(inside)) damage(inside, 'it is in the backup twice');
        const databaseCopy = inside === 'database.dump' ? openDatabaseCopy(path) : undefined;
        files.set(inside, await readFileOf(entry.body, keep, inside, databaseCopy, lists));
        const problem = await databaseCopy?.opened();
        if (problem !== undefined) damage(inside, problem);
      }
      last = inside === '' ? entry.path : inside;
    }
  } catch (error) {
    if (error instanceof TarEndedEarlyError) endsEarlyAfter = last;
    else if (error instanceof TarHeaderError) {
      unreadable = true;
      damage(
        last === '' ? 'its first entry' : `the entry after ${last}`,
        'its header is damaged, so nothing after it can be read',
      );
    } else throw error;
  }
  const madeBy = readJson(lists.get('manifest.json'), anyManifest);
  const manifest =
    madeBy?.format === backupFormat
      ? readJson(lists.get('manifest.json'), manifestSchema)
      : undefined;
  const missingFiles = readJson(lists.get('missing-files.json'), missingFilesSchema);
  const withoutFiles = manifest?.files === 'left out';
  const storedFiles = withoutFiles
    ? readJson(lists.get('stored-files.json'), storedFilesSchema)
    : [];
  if (endsEarlyAfter === undefined && !unreadable) {
    checkSums(files, lists.get('checksums.sha256'), damage);
    const needed =
      madeBy?.format !== backupFormat
        ? ['manifest.json']
        : withoutFiles
          ? [...formatFiles, 'stored-files.json']
          : formatFiles;
    for (const entry of needed) if (!files.has(entry)) damage(entry, "it isn't in the backup");
    if (madeBy === undefined) damage('manifest.json', "it can't be read");
    else if (madeBy.format === backupFormat) {
      if (manifest === undefined) damage('manifest.json', "it can't be read");
      if (missingFiles === undefined) damage('missing-files.json', "it can't be read");
      if (storedFiles === undefined && files.has('stored-files.json')) {
        damage('stored-files.json', "it can't be read");
      }
      if (withoutFiles) {
        for (const entry of files.keys()) {
          if (entry.startsWith('files/'))
            damage(entry, 'a backup without files holds no stored file');
        }
      }
      if (manifest !== undefined) {
        const wrong = countsWrong(manifest, files, missingFiles ?? [], storedFiles ?? []);
        if (wrong !== undefined) {
          damage('manifest.json', `its counts don't match what the backup holds (${wrong})`);
        }
      }
    }
  }
  const sums = sumsOf(lists.get('checksums.sha256'));
  return {
    manifest,
    folder: top,
    madeBy,
    entries: [...files].filter(
      ([entry, { sha256 }]) => sums?.get(entry) === sha256 && !damaged.has(entry),
    ).length,
    damaged: [...damaged]
      .map(([entry, problem]) => ({ entry, problem }))
      .sort((a, b) => (a.entry < b.entry ? -1 : a.entry > b.entry ? 1 : 0)),
    endsEarlyAfter,
    missingFiles: missingFiles ?? [],
    storedFiles: storedFiles ?? [],
  };
}

/** Why this PaperStack can't restore a backup made by `madeBy`, if it can't. */
export type NotRestorable =
  | { code: 'backup_unknown_format'; format: number; version: string }
  | { code: 'backup_newer'; version: string };

/**
 * Whether this PaperStack can restore what `read` found: a backup of a format it knows, made by a
 * PaperStack no newer than this one (its newest core migration no newer than `newestOwnMigrationAt`,
 * this PaperStack's own). Nothing when it can.
 */
export function notRestorable(
  read: BackupRead,
  newestOwnMigrationAt: string,
): NotRestorable | undefined {
  const { madeBy, manifest } = read;
  if (madeBy !== undefined && madeBy.format !== backupFormat) {
    return { code: 'backup_unknown_format', format: madeBy.format, version: madeBy.version };
  }
  const newest = manifest?.newestCoreMigrationAt;
  if (manifest !== undefined && newest !== null && newest !== undefined) {
    if (Date.parse(newest) > Date.parse(newestOwnMigrationAt)) {
      return { code: 'backup_newer', version: manifest.version };
    }
  }
  return undefined;
}

/** Reads the body of `entry` through `keep`, hashing it, feeding `databaseCopy`, and holding a list file. */
async function readFileOf(
  body: AsyncIterable<Buffer>,
  keep: NonNullable<ReadOptions['keep']>,
  entry: string,
  databaseCopy: DatabaseCopyOpener | undefined,
  lists: Map<string, Buffer>,
): Promise<ReadFile> {
  const hash = createHash('sha256');
  const held: Buffer[] = [];
  let size = 0;
  let whole = false;
  await keep(
    entry,
    (async function* () {
      try {
        for await (const chunk of body) {
          hash.update(chunk);
          size += chunk.length;
          if (listFiles.has(entry)) held.push(chunk);
          await databaseCopy?.feed(chunk);
          yield chunk;
        }
        whole = true;
      } finally {
        // Cut off inside the copy: `pg_restore` is ended, whatever it says.
        if (databaseCopy !== undefined && !whole)
          await databaseCopy.opened().catch(() => undefined);
      }
    })(),
  );
  if (listFiles.has(entry)) lists.set(entry, Buffer.concat(held));
  return { sha256: hash.digest('hex'), size };
}

/** Reads `body` through, keeping nothing. */
async function drain(_entry: string, body: AsyncIterable<Buffer>): Promise<void> {
  await finished(Readable.from(body).resume());
}

/** `bytes` as JSON fitting `schema`, or nothing when they aren't. */
function readJson<T>(
  bytes: Buffer | undefined,
  schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } },
): T | undefined {
  if (bytes === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    return undefined;
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** The SHA-256 of each entry `checksums.sha256` lists, or nothing when it can't be read. */
function sumsOf(bytes: Buffer | undefined): Map<string, string> | undefined {
  if (bytes === undefined) return undefined;
  const sums = new Map<string, string>();
  for (const line of bytes.toString('utf8').split('\n')) {
    if (line === '') continue;
    const found = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (found === null) return undefined;
    sums.set(found[2] ?? '', found[1] ?? '');
  }
  return sums;
}

/** Checks `files` against `checksums.sha256` both ways, telling each bad entry to `damage`. */
function checkSums(
  files: ReadonlyMap<string, ReadFile>,
  checksums: Buffer | undefined,
  damage: (entry: string, problem: string) => void,
): void {
  const sums = sumsOf(checksums);
  if (sums === undefined) {
    if (checksums !== undefined) damage('checksums.sha256', "it can't be read");
    return;
  }
  for (const [entry, { sha256 }] of files) {
    if (entry === 'checksums.sha256') continue;
    const listed = sums.get(entry);
    if (listed === undefined) damage(entry, "it isn't listed in checksums.sha256");
    else if (listed !== sha256) damage(entry, "its SHA-256 doesn't match checksums.sha256");
  }
  for (const entry of sums.keys()) {
    if (!files.has(entry))
      damage(entry, "it is listed in checksums.sha256 but isn't in the backup");
  }
}

/** Which kind of stored file `key` is, by the storage key layout. */
const kindOfKey = (key: string): MissingFile['kind'] =>
  /^[^/]+\/logos\/[^/]+$/.test(key) ? 'logo' : key.endsWith('-thumbnail') ? 'thumbnail' : 'version';

/**
 * How the manifest's counts differ from what the backup holds, if they do: the stored files of
 * each kind (those listed missing count as held; in a backup without files, those it lists), the
 * version files' bytes (when held, and none is listed missing or damaged) and the OCR language
 * files.
 */
function countsWrong(
  manifest: BackupManifest,
  files: ReadonlyMap<string, ReadFile>,
  missingFiles: readonly MissingFile[],
  storedFiles: readonly StoredFile[],
): string | undefined {
  const held = { versions: 0, versionFileBytes: 0, thumbnails: 0, logos: 0, ocrLanguageFiles: 0 };
  for (const [entry, { size }] of files) {
    if (entry.startsWith('ocr-languages/')) held.ocrLanguageFiles += 1;
    if (!entry.startsWith('files/')) continue;
    const kind = kindOfKey(entry.slice('files/'.length));
    if (kind === 'version') {
      held.versions += 1;
      held.versionFileBytes += size;
    } else if (kind === 'thumbnail') held.thumbnails += 1;
    else held.logos += 1;
  }
  const listed = [...missingFiles.filter(({ problem }) => problem === 'missing'), ...storedFiles];
  for (const file of listed) {
    if (file.kind === 'version') held.versions += 1;
    else if (file.kind === 'thumbnail') held.thumbnails += 1;
    else held.logos += 1;
  }
  const versionsWhole =
    manifest.files === 'included' && !missingFiles.some(({ kind }) => kind === 'version');
  const wrong = (Object.keys(held) as (keyof typeof held)[])
    .filter((name) => name !== 'versionFileBytes' || versionsWhole)
    .filter((name) => manifest.counts[name] !== held[name])
    .map((name) => `${name}: ${String(manifest.counts[name])} counted, ${String(held[name])} held`);
  return wrong.length === 0 ? undefined : wrong.join(', ');
}
