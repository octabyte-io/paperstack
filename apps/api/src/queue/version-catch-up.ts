import type { Logger, OnModuleDestroy } from '@nestjs/common';
import { and, desc, isNull, type SQL, sql } from 'drizzle-orm';
import { RepeatedSweep } from '../clock/repeated-sweep.js';
import type { Database } from '../database/database.js';
import { documents, documentVersions } from '../database/schema/index.js';
import { onlyCurrentVersion } from '../documents/current-version.js';
import type { VersionJobs } from './version-jobs.js';

/**
 * Injection token of how many jobs one catch-up run adds at most (500), the same for every kind.
 * Tests swap in a smaller one (see `swapProviders` in `src/testing/`); the shipped app has no
 * switch.
 */
export const CATCH_UP_LIMIT = Symbol('CatchUpLimit');

const catchUpEvery = 15 * 60 * 1000;

/** How long a run waits for the queue to first reach its server before leaving it for later. */
const firstConnectMs = 2000;

/** A current version still waiting for its job, with where its document sits in the order. */
interface WaitingVersion {
  versionId: string;
  documentId: string;
  /** The document's creation time as Postgres prints it, keeping every microsecond for paging. */
  createdAt: string;
}

/** Each document's current version (its newest), every column, as one catch-up query joins it. */
const currentVersion = (database: Database) =>
  onlyCurrentVersion(database.db.select().from(documentVersions).$dynamic()).as('current');

/** The current version of a document, whose columns a catch-up's condition reads. */
type CurrentVersion = ReturnType<typeof currentVersion>;

/** What one kind of catch-up is about, as the code and the log name it. */
export interface CatchUpPurpose {
  logger: Logger;
  /** The start of its log lines, such as `Thumbnail catch-up`. */
  name: string;
  /** Whether a current version still waits for its job (its stored type, nothing recorded yet). */
  waiting: (current: CurrentVersion) => SQL | undefined;
}

/**
 * Queues one kind of version job (thumbnail, text) for every current version still waiting for
 * it: once when the worker starts, then every 15 minutes. It covers documents stored before the
 * job existed, and uploads whose job couldn't be queued. Only each document's current version, of
 * documents in use, that the kind's `waiting` condition picks. Newest documents first, at most
 * `limit` jobs per run, each behind every fresh upload's job. A version with a job already
 * (waiting, or failed and still kept) is skipped, so runs and workers never queue it twice. While
 * the queue server has never been reached (it often starts alongside the worker), the start-up run
 * waits for it in the background, so the worker still starts at once.
 */
export abstract class VersionCatchUp extends RepeatedSweep implements OnModuleDestroy {
  /** Whether a run is already set to go as soon as the queue server is first reached. */
  private waitingForQueue = false;
  private stopped = false;

  constructor(
    private readonly database: Database,
    private readonly jobs: VersionJobs,
    private readonly limit: number,
    private readonly purpose: CatchUpPurpose,
  ) {
    super(purpose.logger, `The ${purpose.name.toLowerCase()} failed`, catchUpEvery);
  }

  protected async sweep(): Promise<void> {
    if (!(await this.reachedSoon())) {
      this.runOnceReached();
      return;
    }
    let queued = 0;
    let after: WaitingVersion | undefined;
    while (queued < this.limit) {
      const page = await this.waitingVersions(after);
      for (const { versionId } of page) {
        if (queued === this.limit) break;
        if (await this.jobs.addBehindUploads(versionId)) queued++;
      }
      after = page.at(-1);
      if (page.length < this.limit) break;
    }
    if (queued > 0) {
      this.purpose.logger.log(
        `${this.purpose.name} queued ${String(queued)} version${queued === 1 ? '' : 's'}`,
      );
    }
  }

  override onModuleDestroy(): void {
    this.stopped = true;
    super.onModuleDestroy();
  }

  /**
   * Whether the queue has reached its server, waiting a few seconds for it the first time. Until it
   * has, every queue call would wait for it, so a run would never end.
   */
  private async reachedSoon(): Promise<boolean> {
    if (this.jobs.isReached) return true;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        resolve(false);
      }, firstConnectMs);
    });
    try {
      return await Promise.race([this.jobs.reached.then(() => true), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Sets one run to go as soon as the queue server is first reached (once, however often asked). */
  private runOnceReached(): void {
    if (this.waitingForQueue) return;
    this.waitingForQueue = true;
    this.purpose.logger.warn(
      `The ${this.purpose.name.toLowerCase()} waits for the queue server, and runs as soon as it is reached.`,
    );
    this.jobs.reached.then(
      () => {
        if (!this.stopped) void this.runNow();
      },
      () => undefined,
    );
  }

  /** A page of current versions still waiting for their job, newest documents first. */
  private waitingVersions(after: WaitingVersion | undefined): Promise<WaitingVersion[]> {
    const current = currentVersion(this.database);
    return this.database.db
      .select({
        versionId: current.id,
        documentId: documents.id,
        createdAt: sql<string>`${documents.createdAt}::text`,
      })
      .from(documents)
      .innerJoinLateral(current, sql`true`)
      .where(
        and(
          isNull(documents.deletedAt),
          this.purpose.waiting(current),
          after &&
            sql`(${documents.createdAt}, ${documents.id}) < (${after.createdAt}::timestamptz, ${after.documentId}::uuid)`,
        ),
      )
      .orderBy(desc(documents.createdAt), desc(documents.id))
      .limit(this.limit);
  }
}
