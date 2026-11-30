import type { Readable } from 'node:stream';

/** What `upload` measured while the file streamed in. */
export interface UploadResult {
  sizeBytes: number;
  /** SHA-256 of the stored bytes, 64 lowercase hex characters. */
  sha256: string;
}

/**
 * A stored file being read back. `size` is always the whole file's size, even when only some of
 * its bytes are read. Destroying `stream` releases the file handle or connection.
 */
interface Download {
  stream: Readable;
  size: number;
}

/** Some bytes of a stored file: from `start` to `end`, both counted from 0 and both included. */
export interface ByteRange {
  start: number;
  end: number;
}

/** What `isReady` found. `reason` says why storage is down, for the api log only. */
type StorageReadiness = { ready: true } | { ready: false; reason: string };

/**
 * Where PaperStack keeps files (ADR 0007). Every provider passes the same contract suite.
 *
 * Keys are chosen by the caller: `[a-z0-9-]` parts joined by `/`. Any other key is refused with
 * `StorageInvalidKeyError`. Keys are never reused, so uploading to a used key replaces the file.
 * Only `StorageNotFoundError` and `StorageInvalidKeyError` are named; every other failure passes
 * through unwrapped.
 */
export interface StorageProvider {
  /** Stores the stream under `key`. A failing or cancelled stream rejects and leaves nothing under the key. */
  upload(key: string, stream: Readable): Promise<UploadResult>;
  /**
   * Resolves once the file is confirmed there; otherwise rejects with `StorageNotFoundError` before
   * any byte. With `range`, which the caller keeps within the file, only those bytes are read.
   */
  download(key: string, range?: ByteRange): Promise<Download>;
  /** Whether a file is stored under `key`, asked without reading it (a backup's file list is checked so). */
  has(key: string): Promise<boolean>;
  /** Removes the file. A missing file is success. */
  delete(key: string): Promise<void>;
  /** Runs once at api boot; throws with a plain message when the storage can't be used. */
  prepare(): Promise<void>;
  /** One cheap check for readiness, without writing anything; when not ready, says why. */
  isReady(): Promise<StorageReadiness>;
}

export class StorageNotFoundError extends Error {
  constructor(readonly key: string) {
    super(`No stored file under key "${key}".`);
    this.name = 'StorageNotFoundError';
  }
}

export class StorageInvalidKeyError extends Error {
  constructor(readonly key: string) {
    super(`"${key}" is not a valid storage key: use [a-z0-9-] parts joined by "/".`);
    this.name = 'StorageInvalidKeyError';
  }
}

const validKey = /^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/;

/** Splits a valid key into its parts, or throws `StorageInvalidKeyError`. */
export function keyParts(key: string): string[] {
  if (!validKey.test(key)) throw new StorageInvalidKeyError(key);
  return key.split('/');
}

/** A failure's message, for a readiness reason. */
export function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
