import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { StorageNotFoundError } from '@paperstack/storage';
import type { LeftOutReason } from '../export-picture.js';
import type { LaidOutFile } from './archive-layout.js';

// A stored file is checked against its SHA-256 before its first byte goes into the ZIP, since a ZIP
// streamed into storage can't take back what it has written. A version deleted for good since the
// frozen moment, or whose file is gone or damaged, is left out instead (ADR 0142).

/** What reading the stored files needs from outside. */
export interface StoredFiles {
  /** Opens a stored file by its storage key; `StorageNotFoundError` when it is gone. */
  openFile: (storageKey: string) => Promise<Readable>;
  /** Whether version `versionId` was deleted (for good) since the frozen moment. */
  wasDeleted: (versionId: string) => Promise<boolean>;
}

/** A file read again as it is written, and its size (checked once already). */
export interface StreamedFile {
  data: Readable;
  size: number;
}

/** Files up to this size are checked and written from memory, read once; larger ones are read twice. */
const heldUpToBytes = 8 * 1024 * 1024;

/** The file's bytes changed between being checked and being written. */
class ChangedWhileWrittenError extends Error {
  constructor(storageKey: string) {
    super(`The stored file under key ${storageKey} changed while it was written.`);
    this.name = 'ChangedWhileWrittenError';
  }
}

/** Why a file found gone can't go in: its version was deleted for good, or only its file is gone. */
async function whyGone(file: LaidOutFile, files: StoredFiles): Promise<LeftOutReason> {
  return (await files.wasDeleted(file.versionId)) ? 'deleted_while_running' : 'missing_or_damaged';
}

/** Opens `file`, or answers why it is gone. */
async function opened(file: LaidOutFile, files: StoredFiles): Promise<Readable | LeftOutReason> {
  try {
    return await files.openFile(file.storageKey);
  } catch (error) {
    if (error instanceof StorageNotFoundError) return whyGone(file, files);
    throw error;
  }
}

/** `stream`'s bytes as they pass, failing at the end if they no longer match `sha256`. */
async function* matching(
  stream: Readable,
  sha256: string,
  storageKey: string,
): AsyncGenerator<Buffer> {
  const hash = createHash('sha256');
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    hash.update(chunk);
    yield chunk;
  }
  if (hash.digest('hex') !== sha256) throw new ChangedWhileWrittenError(storageKey);
}

/**
 * The bytes to write for `file` (in memory when small, else a stream read again and its size), or
 * why it is left out:`deleted_while_running` when its version was deleted for good since the frozen moment,
 * `missing_or_damaged` when its stored file is gone or fails its SHA-256. A file whose bytes change
 * between the check and the write fails the ZIP's stream, so that try starts again.
 */
export async function checkedFile(
  file: LaidOutFile,
  files: StoredFiles,
): Promise<Buffer | StreamedFile | LeftOutReason> {
  if (await files.wasDeleted(file.versionId)) return 'deleted_while_running';
  const first = await opened(file, files);
  if (typeof first === 'string') return first;
  const hash = createHash('sha256');
  let held: Buffer[] | undefined = [];
  let heldBytes = 0;
  for await (const chunk of first as AsyncIterable<Buffer>) {
    hash.update(chunk);
    heldBytes += chunk.length;
    if (heldBytes > heldUpToBytes) held = undefined;
    else held?.push(chunk);
  }
  if (hash.digest('hex') !== file.sha256) return 'missing_or_damaged';
  if (held) return Buffer.concat(held);
  const again = await opened(file, files);
  if (typeof again === 'string') return again;
  return { data: Readable.from(matching(again, file.sha256, file.storageKey)), size: heldBytes };
}
