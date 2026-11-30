import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import { StorageNotFoundError, type StorageProvider } from '@paperstack/storage';
import type { NamedFile } from './backup-picture.js';
import type { TarEntry } from './tar.js';

/** A file the copy found missing from storage, or whose bytes don't match its SHA-256. */
export type MissingFile = DistributiveOmit<NamedFile, 'sha256'> & {
  problem: 'missing' | 'damaged';
};

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** One thing in a folder the backup holds as it is (`plugins/`, `ocr-languages/`). */
interface FolderItem {
  /** Its path inside the folder, `/`-separated; '' for the folder itself. */
  path: string;
  kind: 'file' | 'folder';
  size: number;
  mode: number;
  modifiedAt: Date;
}

/**
 * Everything in `folder`, itself first, then each folder before what it holds, by name; only
 * folders and plain files (a link or anything else is left out). A folder that isn't there holds
 * nothing.
 */
export async function folderItems(folder: string): Promise<FolderItem[]> {
  const itself = await lstat(folder).catch(() => undefined);
  const root: FolderItem = {
    path: '',
    kind: 'folder',
    size: 0,
    mode: 0o755,
    modifiedAt: itself?.mtime ?? new Date(0),
  };
  if (!itself?.isDirectory()) return [root];
  const found = await readdir(folder, { recursive: true, withFileTypes: true });
  const items: FolderItem[] = [];
  for (const entry of found) {
    if (!entry.isDirectory() && !entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    const stats = await lstat(full);
    items.push({
      path: relative(folder, full).split(sep).join('/'),
      kind: entry.isDirectory() ? 'folder' : 'file',
      size: entry.isDirectory() ? 0 : stats.size,
      mode: stats.mode & 0o777,
      modifiedAt: stats.mtime,
    });
  }
  items.sort((a, b) => (a.path < b.path ? -1 : 1));
  return [root, ...items];
}

/** The entries of `items` from `folder`, under `under` in the tar. */
export function* folderEntries(folder: string, items: FolderItem[], under: string) {
  for (const item of items) {
    const path = item.path === '' ? under : `${under}/${item.path}`;
    yield item.kind === 'folder'
      ? { kind: 'folder' as const, path, mode: item.mode, modifiedAt: item.modifiedAt }
      : {
          kind: 'file' as const,
          path,
          size: item.size,
          mode: item.mode,
          modifiedAt: item.modifiedAt,
          body: createReadStream(join(folder, item.path)) as AsyncIterable<Buffer>,
        };
  }
}

/**
 * What `error` says went wrong: its message or, when that is empty (Node's AggregateError when no address of
 * a name such as `localhost` answers), its errors' messages, or else its code.
 */
function failureText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.message !== '') return error.message;
  const inner =
    error instanceof AggregateError ? error.errors.map(failureText).filter(Boolean) : [];
  if (inner.length > 0) return inner.join('; ');
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : error.name;
}

/** Thrown when storage fails, other than a file not being there, while the backup reads it. */
export class StorageUnreachableError extends Error {
  constructor(cause: unknown) {
    super(failureText(cause), { cause });
    this.name = 'StorageUnreachableError';
  }
}

/**
 * The entries of the stored files `files` names, read by key from `storage`, each under
 * `files/<key>` in `under`. A file not in storage is left out, and one whose bytes don't match its
 * version's SHA-256 is kept as it is; both are told to `onMissing` as they are found. Any other
 * failure of storage, before a file or partway through it, is a `StorageUnreachableError`.
 */
export async function* storedFileEntries(
  storage: StorageProvider,
  files: readonly NamedFile[],
  under: string,
  modifiedAt: Date,
  onMissing: (missing: MissingFile) => void,
): AsyncGenerator<TarEntry> {
  for (const file of files) {
    const { sha256, ...named } = file.kind === 'version' ? file : { ...file, sha256: undefined };
    let download: Awaited<ReturnType<StorageProvider['download']>>;
    try {
      download = await storage.download(file.storageKey);
    } catch (error) {
      if (!(error instanceof StorageNotFoundError)) throw new StorageUnreachableError(error);
      onMissing({ ...named, problem: 'missing' });
      continue;
    }
    yield {
      kind: 'file',
      path: `${under}/files/${file.storageKey}`,
      size: download.size,
      modifiedAt,
      body: checkedAgainst(download.stream, sha256, () => {
        onMissing({ ...named, problem: 'damaged' });
      }),
    };
  }
}

/** `stream`'s bytes, calling `onDamage` at the end when they don't hash to `sha256` (if given). */
async function* checkedAgainst(
  stream: AsyncIterable<Buffer>,
  sha256: string | undefined,
  onDamage: () => void,
): AsyncGenerator<Buffer> {
  const hash = createHash('sha256');
  const iterator = stream[Symbol.asyncIterator]();
  let ended = false;
  try {
    for (;;) {
      let next: IteratorResult<Buffer>;
      try {
        next = await iterator.next();
      } catch (error) {
        ended = true;
        throw new StorageUnreachableError(error);
      }
      if (next.done === true) break;
      hash.update(next.value);
      yield next.value;
    }
    ended = true;
  } finally {
    // A reader that stops early lets go of the file.
    if (!ended) await iterator.return?.();
  }
  if (sha256 !== undefined && hash.digest('hex') !== sha256) onDamage();
}

/** `text` as a file entry. */
export function textEntry(path: string, text: string, modifiedAt: Date): TarEntry {
  const bytes = Buffer.from(text);
  return {
    kind: 'file',
    path,
    size: bytes.length,
    mode: 0o600,
    modifiedAt,
    body: Readable.from([bytes]),
  };
}

/**
 * `entries`, each file's bytes hashed on the way through; once a file ends, `onSum` is told its
 * path and SHA-256.
 */
export async function* summed(
  entries: AsyncIterable<TarEntry> | Iterable<TarEntry>,
  onSum: (path: string, sha256: string) => void,
): AsyncGenerator<TarEntry> {
  for await (const entry of entries) {
    if (entry.kind === 'folder') {
      yield entry;
      continue;
    }
    const { body, path } = entry;
    yield {
      ...entry,
      body: (async function* () {
        const hash = createHash('sha256');
        for await (const chunk of body) {
          hash.update(chunk);
          yield chunk;
        }
        onSum(path, hash.digest('hex'));
      })(),
    };
  }
}
