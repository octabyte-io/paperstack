import { Inject, Injectable, Logger } from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { Readable } from 'node:stream';
import { Clock } from '../clock/clock.js';
import { day } from '../clock/days.js';
import { Database, type Transaction } from '../database/database.js';
import { documentExports, documentVersions, memberships } from '../database/schema/index.js';
import { SightService } from '../sight/sight.service.js';
import { exportStorageKey } from '../storage/storage-keys.js';
import { isOutOfSpace } from '../storage/storage-full.js';
import { STORAGE } from '../storage/storage.module.js';
import { isUnreachable } from '../storage/storage-unreachable.js';
import { exportArchive } from './archive/export-archive.js';
import { exportsOverChannel, triesInAll } from './export-jobs.js';
import { type DetailedPicture, withDetails } from './export-details.js';
import { type ExportCover, ExportFolderGoneError, readExportPicture } from './export-picture.js';
import { wordsOf } from './export-version-texts.js';

/** How long a ready export is kept (ADR 0142). */
const keptFor = 7 * day;

/** How often a running export's progress is saved on its row. */
const progressEveryMs = 1000;

type ExportRow = typeof documentExports.$inferSelect;

/** Counts the bytes of `source` into `counter` as they pass. */
async function* counted(source: Readable, counter: { bytes: number }): AsyncGenerator<Buffer> {
  for await (const chunk of source as AsyncIterable<Buffer>) {
    counter.bytes += chunk.length;
    yield chunk;
  }
}

/** What export `row` covers, as it was started. */
function coverOf(row: ExportRow): ExportCover {
  if (row.scope === 'organization') return { scope: 'organization' };
  if (row.scope === 'selection') return { scope: 'selection', documentIds: row.documentIds ?? [] };
  if (row.folderId === null) throw new ExportFolderGoneError();
  return { scope: 'folder', folderId: row.folderId };
}

/** The export was cancelled while it was built: it stops between documents. */
class ExportCancelledError extends Error {
  constructor() {
    super('The export was cancelled.');
    this.name = 'ExportCancelledError';
  }
}

/** A try failed and the export waits for its next one: the job fails, so the queue tries again. */
class ExportTryFailedError extends Error {
  constructor(exportId: string, tries: number) {
    super(
      `Try ${String(tries)} of ${String(triesInAll)} of export ${exportId} failed; it starts again from scratch.`,
    );
    this.name = 'ExportTryFailedError';
  }
}

/** Tells the api, once `tx` commits, that an export is now ready or failed. */
const tellOver = (tx: Transaction) => tx.execute(sql`select pg_notify(${exportsOverChannel}, '')`);

/** What a failed export shows when its folder went away before it began. */
const folderGone = 'the folder was deleted or you can no longer see it';

/** The few words a failed export shows for `error`. */
function problemOf(error: unknown): string {
  if (isOutOfSpace(error)) return 'storage is full';
  if (isUnreachable(error)) return 'storage could not be reached';
  return 'something went wrong';
}

/**
 * Builds one export in the worker (ADR 0024, ADR 0142): reads its frozen picture, streams its ZIP
 * straight into storage under `exports/<organizationId>/<exportId>` and marks it ready.
 */
@Injectable()
export class ExportBuilder {
  private readonly logger = new Logger('Exports');

  constructor(
    private readonly database: Database,
    private readonly sight: SightService,
    private readonly clock: Clock,
    @Inject(STORAGE) private readonly storage: StorageProvider,
  ) {}

  /**
   * Builds export `exportId` from scratch, from a new frozen moment, if it is still live (a job for
   * an export that is over or gone does nothing). A failed try deletes the half-built ZIP; the
   * export then waits for its next try (this throws, so the queue tries again), or after the last
   * of {@link triesInAll} tries is marked failed with a short problem. The reason goes to the log.
   * Once it is cancelled, it stops after the document being written and deletes the half-built ZIP.
   */
  async build(exportId: string): Promise<void> {
    const row = await this.claim(exportId);
    if (!row) {
      await this.giveUpCrashed(exportId);
      return;
    }
    const key = exportStorageKey(row.organizationId, row.id);
    try {
      const picture = await this.frozenPicture(row);
      await this.write(row, picture, key);
    } catch (error) {
      await this.storage.delete(key).catch(() => undefined);
      if (error instanceof ExportCancelledError) {
        this.logger.log(`Stopped building export ${row.id}: it was cancelled.`);
        return;
      }
      if (error instanceof ExportFolderGoneError) {
        this.logger.log(
          `Export ${row.id} failed: its folder was deleted or is hidden from its starter.`,
        );
        await this.fail(row.id, folderGone);
        return;
      }
      this.logger.error(
        `Could not build export ${row.id} (try ${String(row.tries)} of ${String(triesInAll)}): ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
      if (row.tries < triesInAll && (await this.waitForNextTry(row.id))) {
        throw new ExportTryFailedError(row.id, row.tries);
      }
      await this.fail(row.id, problemOf(error));
    }
  }

  /**
   * Marks the export running for one more try, and answers it: a waiting one, or a running one
   * whose worker crashed (the queue hands its job on only once that worker's lock has run out).
   * Nothing when it is over or gone, or when it has had all its tries.
   */
  private async claim(exportId: string): Promise<ExportRow | undefined> {
    const [row] = await this.database.db
      .update(documentExports)
      .set({
        state: 'running',
        runningAt: this.clock.now(),
        tries: sql`${documentExports.tries} + 1`,
      })
      .where(
        and(
          eq(documentExports.id, exportId),
          inArray(documentExports.state, ['waiting', 'running']),
          lt(documentExports.tries, triesInAll),
        ),
      )
      .returning();
    return row;
  }

  /** A running export whose last try crashed its worker: failed, its half-built ZIP deleted. */
  private async giveUpCrashed(exportId: string): Promise<void> {
    const [crashed] = await this.database.db
      .select({ organizationId: documentExports.organizationId })
      .from(documentExports)
      .where(and(eq(documentExports.id, exportId), eq(documentExports.state, 'running')));
    if (!crashed) return;
    this.logger.error(`Export ${exportId} crashed on its last try.`);
    await this.storage.delete(exportStorageKey(crashed.organizationId, exportId));
    await this.fail(exportId, 'something went wrong');
  }

  /** Puts a running export back to waiting for its next try; false when it is no longer running. */
  private async waitForNextTry(exportId: string): Promise<boolean> {
    const waiting = await this.database.db
      .update(documentExports)
      .set({ state: 'waiting' })
      .where(and(eq(documentExports.id, exportId), eq(documentExports.state, 'running')))
      .returning({ id: documentExports.id });
    return waiting.length > 0;
  }

  /** Marks a running export failed with `problem`, telling the api so it can email its starter. */
  private async fail(exportId: string, problem: string): Promise<void> {
    await this.database.db.transaction(async (tx) => {
      const failed = await tx
        .update(documentExports)
        .set({ state: 'failed', problem, finishedAt: this.clock.now() })
        .where(and(eq(documentExports.id, exportId), eq(documentExports.state, 'running')))
        .returning({ id: documentExports.id });
      if (failed.length > 0) await tellOver(tx);
    });
  }

  /** Whether export `exportId` is still running: not cancelled (nor gone) meanwhile. */
  private async stillRunning(exportId: string): Promise<boolean> {
    const [row] = await this.database.db
      .select({ state: documentExports.state })
      .from(documentExports)
      .where(eq(documentExports.id, exportId));
    return row?.state === 'running';
  }

  /**
   * Everything the ZIP holds, read through one repeatable-read snapshot, so every read sees the
   * same moment, with the person's access (through Sight) as it is then. It only reads, so a
   * delete never waits for it.
   */
  private frozenPicture(row: ExportRow): Promise<DetailedPicture> {
    const { organizationId, membershipId, versions } = row;
    const cover = coverOf(row);
    return this.database.db.transaction(
      async (tx) => {
        const asOf = this.clock.now();
        const [member] = await tx
          .select({ role: memberships.role })
          .from(memberships)
          .where(eq(memberships.id, membershipId));
        if (!member) throw new Error('The person who started the export is gone.');
        const sights = await this.sight.ofEach(
          organizationId,
          [{ membershipId, role: member.role }],
          tx,
        );
        const sight = sights.get(membershipId);
        if (!sight) throw new Error('No sight was worked out for the person.');
        const picture = await readExportPicture(
          tx,
          sight,
          { ...cover, organizationId, versions },
          asOf,
        );
        return withDetails(
          tx,
          { organizationId, scope: row.scope, startedBy: row.startedBy, startedAt: row.createdAt },
          picture,
        );
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  /** Streams the ZIP of `picture` into storage under `key`, saving progress, then marks it ready. */
  private async write(row: ExportRow, picture: DetailedPicture, key: string): Promise<void> {
    const { db } = this.database;
    const progress = { documents: 0, bytes: 0 };
    const archive = exportArchive(picture, {
      openFile: async (storageKey) => (await this.storage.download(storageKey)).stream,
      // Read as it is now, not at the frozen moment: deleting a document never waits for an export.
      wasDeleted: async (versionId) =>
        (
          await db
            .select({ id: documentVersions.id })
            .from(documentVersions)
            .where(eq(documentVersions.id, versionId))
        ).length === 0,
      // Which texts go in is frozen; their words are read when their turn comes, so the picture
      // never holds every version's words at once.
      readText: (versionId, plugin) => wordsOf(db, versionId, plugin),
      onDocumentDone: async () => {
        progress.documents += 1;
        if (!(await this.stillRunning(row.id))) throw new ExportCancelledError();
      },
    });
    await db
      .update(documentExports)
      .set({
        fileName: archive.fileName,
        asOf: picture.asOf,
        documentCount: picture.documents.length,
        leftOutCount: picture.leftOut.length,
        documentsDone: 0,
        bytesWritten: 0,
      })
      .where(eq(documentExports.id, row.id));
    const saveProgress = () =>
      db
        .update(documentExports)
        .set({ documentsDone: progress.documents, bytesWritten: progress.bytes })
        .where(and(eq(documentExports.id, row.id), eq(documentExports.state, 'running')))
        .catch((error: unknown) => {
          this.logger.warn(`Could not save the progress of export ${row.id}: ${String(error)}`);
        });
    const timer = setInterval(() => void saveProgress(), progressEveryMs);
    let stored: { sizeBytes: number };
    try {
      stored = await this.storage.upload(key, Readable.from(counted(archive.stream, progress)));
    } finally {
      clearInterval(timer);
    }
    const now = this.clock.now();
    const marked = await db.transaction(async (tx) => {
      const ready = await tx
        .update(documentExports)
        .set({
          state: 'ready',
          storageKey: key,
          sizeBytes: stored.sizeBytes,
          // Documents and files found deleted, gone or damaged meanwhile were left out.
          documentCount: archive.counts.documents,
          leftOutCount: archive.counts.leftOut,
          documentsDone: archive.counts.documents,
          bytesWritten: stored.sizeBytes,
          readyAt: now,
          keepUntil: new Date(now.getTime() + keptFor),
          finishedAt: now,
        })
        .where(and(eq(documentExports.id, row.id), eq(documentExports.state, 'running')))
        .returning({ id: documentExports.id });
      if (ready.length > 0) await tellOver(tx);
      return ready;
    });
    // Cancelled or gone meanwhile: the ZIP is nobody's.
    if (marked.length === 0) await this.storage.delete(key);
  }
}
