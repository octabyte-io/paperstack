import type { StorageProvider } from '@paperstack/storage';
import { HintedFailure, type Terminal } from '../cli/command.js';
import type { MissingFile } from './backup-entries.js';
import type { StoredFile } from './backup-manifest.js';
import { missingLine } from './backup-words.js';

// Checking a backup without files against the storage its files must already be in (ADR 0146),
// for `paperstack restore --files-in-storage` and `restore --check --files-in-storage`.

/** How many files are asked about at once: a bucket answers each in a round trip. */
const askedAtOnce = 16;

/**
 * The files of `listed` that aren't in `storage`, in the list's order, each as a missing file.
 * Storage that fails to answer throws `storage_unreachable`, saying `then` what comes next.
 */
export async function filesNotInStorage(
  storage: StorageProvider,
  listed: readonly StoredFile[],
  then: string,
): Promise<MissingFile[]> {
  const found: boolean[] = [];
  let next = 0;
  const ask = async () => {
    while (next < listed.length) {
      const at = next;
      next += 1;
      found[at] = await storage.has(listed[at]?.storageKey ?? '');
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(askedAtOnce, listed.length) }, ask));
  } catch (error) {
    throw new HintedFailure(
      'storage_unreachable',
      `the storage couldn't be reached while the backup's files were looked for in it (${error instanceof Error ? error.message : String(error)})`,
      `check that the storage is up and the api reaches it, then ${then}.`,
    );
  }
  return listed.filter((_, at) => found[at] !== true).map(missingOf);
}

/** `file`, listed by a backup without files, as a file missing from storage. */
function missingOf(file: StoredFile): MissingFile {
  const { storageKey } = file;
  return file.kind === 'logo'
    ? { kind: 'logo', storageKey, organization: file.organization, problem: 'missing' }
    : {
        kind: file.kind,
        storageKey,
        document: file.document,
        version: file.version,
        problem: 'missing',
      };
}

/** Names on `terminal` (if given) each file `missing` from storage, by what it is and its key. */
export function nameMissing(missing: readonly MissingFile[], terminal: Terminal | undefined): void {
  for (const file of missing) {
    terminal?.err(`warning: ${missingLine(file)} from storage (${file.storageKey})`);
  }
}

/** Restore of a backup without files, without `--files-in-storage`. */
export const filesLeftOut = () =>
  new HintedFailure(
    'files_not_in_storage',
    'this backup was made without its files, so restore needs them already in storage',
    'put the files back into the storage this install uses, then run the same restore with --files-in-storage.',
  );

/**
 * The failure of `count` files a backup without files lists not being in storage: refusing the
 * restore, nothing changed, or failing its check (`checking`).
 */
export function filesNotInStorageFailure(count: number, checking: boolean): HintedFailure {
  const one = count === 1;
  const files = one
    ? "1 file the backup lists isn't"
    : `${String(count)} files the backup lists aren't`;
  const them = one ? 'it' : 'them';
  return checking
    ? new HintedFailure(
        'files_not_in_storage',
        `${files} in storage`,
        `put ${them} back into the storage this install uses before restoring this backup.`,
      )
    : new HintedFailure(
        'files_not_in_storage',
        `${files} in storage, so nothing was changed`,
        `put ${them} back into the storage this install uses, or run the same restore with --allow-missing-files to restore without ${them}.`,
      );
}
