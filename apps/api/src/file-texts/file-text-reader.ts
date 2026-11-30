import { fileURLToPath } from 'node:url';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { UnrecoverableError } from 'bullmq';
import { eq } from 'drizzle-orm';
import { AuditRecorder } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { documentVersions, documentVersionTexts } from '../database/schema/index.js';
import {
  LastingFailure,
  ownProcessMemoryCapMb,
  runInOwnProcess,
} from '../own-process/run-in-own-process.js';
import { readStart } from '../storage/read-start.js';
import { STORAGE } from '../storage/storage.module.js';
import { isFileTextOf } from './file-text-row.js';
import { saveFailedFileText, saveFileText } from './save-file-text.js';
import { textJobNames } from './text-jobs.js';
import { TextReadLimits } from './text-read-limits.js';
import type { TextReaderName } from './text-reader.js';
import { bytesToRead, readerOf } from './text-types.js';

/** The reader, beside this file. */
const reader = fileURLToPath(new URL('./text-reader.js', import.meta.url));

/** Reads one version's file text, for the worker (ADR 0024, ADR 0027). */
@Injectable()
export class FileTextReader {
  private readonly logger = new Logger(textJobNames.logContext);

  constructor(
    private readonly database: Database,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    private readonly clock: Clock,
    private readonly limits: TextReadLimits,
    private readonly recorder: AuditRecorder,
  ) {}

  /**
   * Reads and saves the file text of the version, unless there is nothing to read: the version is
   * gone, or has its `file` row already (so a repeat job does nothing). A version of a document in
   * the trash is still read. Only the first 4 MB of a plain text file are read (all of any other
   * file), in the reader's own process, within its time limit, 512 MB and its output cap; output
   * over the cap is cut, not a failure.
   *
   * A lasting failure (a stored type whose text is not read, or a file the reader can't read within
   * its limits) is saved as a failed row and thrown as an `UnrecoverableError`, so it is never tried
   * again; the reason is only logged. Anything else (storage or the database unreachable) is thrown
   * as it is, to be tried again, and saves nothing. Saving the text, or giving up on it, records
   * `version.text_read` (ADR 0121).
   */
  async read(versionId: string): Promise<void> {
    const { db } = this.database;
    const [version] = await db
      .select({ storageKey: documentVersions.storageKey, mimeType: documentVersions.mimeType })
      .from(documentVersions)
      .where(eq(documentVersions.id, versionId));
    if (!version || (await this.hasFileText(versionId))) return;
    const textReader = readerOf(version.mimeType);
    if (textReader === undefined) {
      return this.giveUp(versionId, `Its stored type ${version.mimeType} has no text reader.`);
    }

    const file = await this.storage.download(version.storageKey);
    const start = await readStart(file.stream, bytesToRead(version.mimeType));
    const { output, cut } = await this.runReader(versionId, start, textReader);
    // A cut output may end inside a character, which is left out.
    const text = new TextDecoder().decode(output, { stream: cut });
    if (cut) {
      this.logger.log(
        `Cut the file text of version ${versionId} at the reader's ${String(output.length)} bytes of output.`,
      );
    }
    await saveFileText(
      db,
      this.recorder,
      { versionId, text, mimeType: version.mimeType, cutByReader: cut },
      this.logger,
    );
  }

  private async hasFileText(versionId: string): Promise<boolean> {
    const [row] = await this.database.db
      .select({ versionId: documentVersionTexts.versionId })
      .from(documentVersionTexts)
      .where(isFileTextOf(versionId));
    return row !== undefined;
  }

  /** Reads the file's text in the reader's own process, within the text limits. */
  private async runReader(versionId: string, file: Buffer, textReader: TextReaderName) {
    try {
      return await runInOwnProcess({
        script: reader,
        args: [textReader],
        file,
        limits: {
          timeLimitMs: this.limits.timeLimitMs,
          memoryCapMb: ownProcessMemoryCapMb,
          outputCapBytes: this.limits.outputCapBytes,
        },
      });
    } catch (error) {
      if (error instanceof LastingFailure) await this.giveUp(versionId, error.message);
      throw error;
    }
  }

  /** Saves the lasting failure as a failed row (the reason is only logged) and stops the job. */
  private async giveUp(versionId: string, reason: string): Promise<never> {
    await saveFailedFileText(this.database.db, this.recorder, versionId, this.clock.now());
    throw new UnrecoverableError(reason);
  }
}
