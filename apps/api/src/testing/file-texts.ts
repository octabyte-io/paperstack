import { Logger } from '@nestjs/common';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { saveFailedFileText, saveFileText } from '../file-texts/save-file-text.js';
import { TEXT_QUEUE, textJobNames } from '../file-texts/text-jobs.js';
import { queryTestDatabase } from './postgres.js';
import { openVersionQueue, runVersionJob, type VersionQueue } from './version-queue.js';

/** A version's `file` row of file text, as the worker left it. */
interface FileTextRow {
  body: string;
  failedAt: Date | null;
  /** Whether `body` is shorter than the text read from the file. */
  cut: boolean;
  /** Whether `tsv` holds exactly the words of `body`. */
  indexesBody: boolean;
}

/** A version's `file` row of file text as it is now, or undefined when it has none. */
export async function readFileText(
  databaseUrl: string,
  versionId: string,
): Promise<FileTextRow | undefined> {
  const [row] = await queryTestDatabase(
    databaseUrl,
    `select body, failed_at as "failedAt", cut, tsv = to_tsvector(config, body) as "indexesBody"
     from document_version_texts where version_id = $1 and source = 'file'`,
    [versionId],
  );
  return row as FileTextRow | undefined;
}

/** Whether the words of a version's file text (its `tsv`) hold `word`, a whole word. */
export async function fileTextHas(
  databaseUrl: string,
  versionId: string,
  word: string,
): Promise<boolean> {
  const [row] = await queryTestDatabase(
    databaseUrl,
    `select coalesce(bool_or(tsv @@ to_tsquery(config, $2)), false) as has
     from document_version_texts where version_id = $1`,
    [versionId, word],
  );
  return row?.has === true;
}

/**
 * Saves `text`, read from a file of stored type `mimeType`, as a version's file text through the same code the worker saves with (tidied, cut
 * and indexed), for tests that need file text in place without running the worker.
 */
export async function putFileText(
  databaseUrl: string,
  versionId: string,
  text: string,
  mimeType = 'text/plain',
): Promise<void> {
  const database = new Database(databaseUrl);
  try {
    await saveFileText(
      database.db,
      new AuditRecorder(new Clock()),
      { versionId, text, mimeType },
      new Logger(textJobNames.logContext),
    );
  } finally {
    await database.onModuleDestroy();
  }
}

/**
 * Saves that reading a version's file failed for good, through the same code the worker saves
 * with, for tests that need a failed row in place without running the worker.
 */
export async function putFailedFileText(databaseUrl: string, versionId: string): Promise<void> {
  const database = new Database(databaseUrl);
  try {
    await saveFailedFileText(
      database.db,
      new AuditRecorder(new Clock()),
      versionId,
      new Date('2026-10-02T09:00:00Z'),
    );
  } finally {
    await database.onModuleDestroy();
  }
}

/** The text queue under a test api's key prefix. */
export function openTextQueue(prefix: string): VersionQueue {
  return openVersionQueue(TEXT_QUEUE, prefix);
}

/**
 * Adds the text job of a version, as the api would, and waits (up to about 15 seconds) until the
 * worker has finished it. Throws when the job failed.
 */
export function runTextJob(queue: VersionQueue, versionId: string): Promise<void> {
  return runVersionJob(queue, 'text', versionId);
}
