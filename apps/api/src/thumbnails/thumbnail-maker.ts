import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { UnrecoverableError } from 'bullmq';
import { and, eq, isNull } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { Database } from '../database/database.js';
import { documentVersions } from '../database/schema/index.js';
import {
  LastingFailure,
  ownProcessMemoryCapMb,
  runInOwnProcess,
} from '../own-process/run-in-own-process.js';
import { readStart } from '../storage/read-start.js';
import { thumbnailStorageKey } from '../storage/storage-keys.js';
import { STORAGE } from '../storage/storage.module.js';
import { ThumbnailTimings } from './thumbnail-timings.js';
import { bytesToRead, supportsThumbnail } from './thumbnail-types.js';

/** The converter, beside this file. */
const converter = fileURLToPath(new URL('./thumbnail-converter.js', import.meta.url));

/** Makes one version's thumbnail, for the worker (ADR 0024). */
@Injectable()
export class ThumbnailMaker {
  constructor(
    private readonly database: Database,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    private readonly clock: Clock,
    private readonly timings: ThumbnailTimings,
  ) {}

  /**
   * Makes and records the thumbnail of the version, unless it has none to make: the version is
   * gone, or already has a thumbnail or a lasting failure (so a repeat job does nothing). A version
   * of a document in the trash still gets one. The picture is saved beside the version's file
   * (`<storageKey>-thumbnail`) and then recorded only while the
   * version still exists and has none; if the version vanished meanwhile, the picture is deleted.
   *
   * A lasting failure (a stored type that gets no thumbnail, or a file the converter can't draw
   * within its limits) is recorded on the version and thrown as an `UnrecoverableError`, so it is
   * never tried again. Anything else (storage or the database unreachable) is thrown as it is, to
   * be tried again.
   */
  async make(versionId: string): Promise<void> {
    const { db } = this.database;
    const [version] = await db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.id, versionId));
    if (!version || version.thumbnailKey !== null || version.thumbnailFailedAt !== null) return;
    if (!supportsThumbnail(version.mimeType)) {
      await this.giveUp(versionId, `Its stored type ${version.mimeType} gets no thumbnail.`);
    }

    const file = await this.storage.download(version.storageKey);
    const picture = await this.convert(
      versionId,
      await readStart(file.stream, bytesToRead(version.mimeType)),
      version.mimeType,
    );
    const key = thumbnailStorageKey(version.storageKey);
    await this.storage.upload(key, Readable.from([picture]));

    const recorded = await db
      .update(documentVersions)
      .set({ thumbnailKey: key })
      .where(and(eq(documentVersions.id, versionId), isNull(documentVersions.thumbnailKey)))
      .returning({ id: documentVersions.id });
    if (recorded.length > 0) return;
    const [stillThere] = await db
      .select({ id: documentVersions.id })
      .from(documentVersions)
      .where(eq(documentVersions.id, versionId));
    if (!stillThere) await this.storage.delete(key);
  }

  /**
   * Draws the thumbnail in the converter's own process, within 512 MB of memory and the time limit.
   * A thumbnail is small, so its output is never capped.
   */
  private async convert(versionId: string, file: Buffer, mimeType: string): Promise<Buffer> {
    try {
      const { output } = await runInOwnProcess({
        script: converter,
        args: [mimeType],
        file,
        limits: {
          timeLimitMs: this.timings.timeLimitMs,
          memoryCapMb: ownProcessMemoryCapMb,
          outputCapBytes: Number.POSITIVE_INFINITY,
        },
      });
      return output;
    } catch (error) {
      if (error instanceof LastingFailure) await this.giveUp(versionId, error.message);
      throw error;
    }
  }

  /** Records the lasting failure on the version (the reason is only logged) and stops the job. */
  private async giveUp(versionId: string, reason: string): Promise<never> {
    await this.database.db
      .update(documentVersions)
      .set({ thumbnailFailedAt: this.clock.now() })
      .where(
        and(
          eq(documentVersions.id, versionId),
          isNull(documentVersions.thumbnailKey),
          isNull(documentVersions.thumbnailFailedAt),
        ),
      );
    throw new UnrecoverableError(reason);
  }
}
