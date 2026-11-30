import type { Readable } from 'node:stream';
import { HttpStatus, type Logger } from '@nestjs/common';
import { type ByteRange, StorageNotFoundError, type StorageProvider } from '@paperstack/storage';
import { ProblemException } from '../api-pattern/problem.js';
import type { AuditRecorder, NewAuditEntry } from '../audit/recorder.js';
import type { Database } from '../database/database.js';
import type { SignedInContext } from '../sessions/signed-in.js';

/** A version's file being read back from storage, with what its download headers need. */
export interface DocumentDownload {
  /** The name it is saved as. */
  fileName: string;
  mimeType: string;
  stream: Readable;
  size: number;
}

/** The document is there but its stored file is not: a storage problem, not a wrong id. */
const documentFileMissing = () =>
  new ProblemException(
    HttpStatus.INTERNAL_SERVER_ERROR,
    'document_file_missing',
    "This document's file could not be found on the server.",
  );

/**
 * Opens the stored file under `key` for download, only the bytes of `range` if given. A file
 * missing from storage answers `500 document_file_missing` and is logged naming the file
 * (`whose`, e.g. "document <id>"); any other storage failure passes through (`500 internal_error`).
 */
export function openStoredFile(
  storage: StorageProvider,
  logger: Logger,
  key: string,
  whose: string,
  range?: ByteRange,
): Promise<{ stream: Readable; size: number }> {
  return storage.download(key, range).catch((error: unknown) => {
    if (!(error instanceof StorageNotFoundError)) throw error;
    logger.error(`The stored file of ${whose} is missing (key ${error.key}).`);
    throw documentFileMissing();
  });
}

/**
 * Opens a download with `open` once its audit entry `entry` is saved, in one transaction: an entry
 * that can't be saved sends no file (the request fails before any byte goes out), and a file that
 * can't be opened leaves no entry. A stream opened when the transaction then fails is released.
 */
export async function recordedDownload(
  database: Database,
  audit: AuditRecorder,
  signedIn: SignedInContext,
  entry: NewAuditEntry,
  open: () => Promise<DocumentDownload>,
): Promise<DocumentDownload> {
  let opened: DocumentDownload | undefined;
  try {
    return await database.db.transaction(async (tx) => {
      await audit.record(tx, signedIn, entry);
      opened = await open();
      return opened;
    });
  } catch (error) {
    opened?.stream.destroy();
    throw error;
  }
}
