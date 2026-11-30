import { HttpStatus, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { listCursor, PageLimit } from '../api-pattern/list-page.js';
import { ProblemException } from '../api-pattern/problem.js';
import { AuditRecorder } from '../audit/recorder.js';
import { organizationSubject } from '../audit/organization-subject.js';
import { Database, type Queryable } from '../database/database.js';
import { documents, documentVersions, documentVersionTexts } from '../database/schema/index.js';
import { isFileTextOf } from '../file-texts/file-text-row.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import type { JobQueueName } from '../queue/core-queue-names.js';
import { CoreQueues, type FailedJobMark, kindOfQueue } from './core-queues.js';
import type { FailedQueueItem, FailedQueueItemPage, RetriedFailed } from './system.schemas.js';

/** Where a page of failed items ends: when the last one failed (in milliseconds) and its id. */
export const failedCursor = listCursor(
  z.strictObject({ failedAt: z.number().int().nonnegative(), id: z.string() }),
);

/** The query of a queue's failed items: where to go on from, and how many to send. */
export const FailedItemsQuery = z.strictObject({
  cursor: failedCursor.Cursor.optional(),
  limit: PageLimit,
});

export type FailedItemsQuery = z.infer<typeof FailedItemsQuery>;

/** A failed job of the caller's organization, with the version and document it is about. */
interface FailedVersionJob extends FailedJobMark {
  versionId: string;
  version: number;
  documentId: string;
  title: string;
  gaveUp: boolean;
}

/** The audit activity of a single Retry in each queue. */
const retriedActivity = {
  thumbnails: 'version.thumbnail_retried',
  'file-texts': 'version.text_reading_retried',
} as const satisfies Record<JobQueueName, string>;

export const noLongerFailed = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'no_longer_failed',
    'This item is no longer failed: it was retried already, or cleaned up.',
  );

/**
 * The failed thumbnail and file-text jobs of Settings → System, and their Retry (ADR 0140). A job
 * is listed while the queue server keeps it failed (30 days) and its version is still in the
 * caller's organization. A Retry first clears the version's "gave up" mark (its failed thumbnail
 * time, or its failed file-text row), so the job does its work again, then puts the job back with
 * 5 fresh tries. The mark is cleared and the entry recorded before the job is put back, so the
 * worker never takes it while the mark is still there; a job whose put-back then fails stays
 * failed without its mark, to be retried again, or caught up once it is cleaned up. A retry sends
 * no event.
 */
@Injectable()
export class FailedQueueItems {
  constructor(
    private readonly database: Database,
    private readonly queues: CoreQueues,
    private readonly recorder: AuditRecorder,
  ) {}

  /** A page of `queue`'s failed jobs in `organizationId`, newest first. */
  async list(
    organizationId: string,
    queue: JobQueueName,
    { cursor, limit }: FailedItemsQuery,
  ): Promise<FailedQueueItemPage> {
    const all = await this.failedJobs(organizationId, queue);
    const after = cursor
      ? all.filter(
          ({ failedAt, id }) =>
            failedAt < cursor.failedAt || (failedAt === cursor.failedAt && id < cursor.id),
        )
      : all;
    const page = after.slice(0, limit);
    const facts = await this.queues.factsOf(
      queue,
      page.map(({ id }) => id),
    );
    const items = page.flatMap((job): FailedQueueItem[] => {
      const fact = facts.get(job.id);
      if (!fact) return [];
      return [
        {
          kind: 'job',
          id: job.id,
          documentId: job.documentId,
          title: job.title,
          version: job.version,
          reason: fact.reason,
          tries: fact.tries,
          failedAt: new Date(job.failedAt).toISOString(),
          gaveUp: job.gaveUp,
        },
      ];
    });
    const last = page.at(-1);
    return {
      items,
      nextCursor:
        after.length > limit && last
          ? failedCursor.encode({ failedAt: last.failedAt, id: last.id })
          : null,
      total: all.length,
    };
  }

  /**
   * How many failed jobs of `queue` are listed in `organizationId` (in any organization when
   * undefined, for the install-wide metrics): those still kept whose version is still there, so
   * the count and the list agree. Throws `503 queue_server_unreachable` while the queue server
   * can't be reached.
   */
  async count(organizationId: string | undefined, queue: JobQueueName): Promise<number> {
    return (await this.failedJobs(organizationId, queue)).length;
  }

  /**
   * Retries the failed job `item` of `queue`, recorded as `version.thumbnail_retried` or
   * `version.text_reading_retried` about its document. `409 no_longer_failed` when it isn't a
   * failed job of the caller's organization (any more).
   */
  async retry(signedIn: SignedInContext, queue: JobQueueName, item: string): Promise<void> {
    const { organizationId } = signedIn.membership;
    const [job] = (await this.failedJobs(organizationId, queue)).filter(({ id }) => id === item);
    if (!job) throw noLongerFailed();
    await this.database.db.transaction(async (tx) => {
      await clearGaveUp(tx, queue, [job.versionId]);
      await this.recorder.record(tx, signedIn, {
        activity: retriedActivity[queue],
        subject: { kind: 'document', id: job.documentId, name: job.title },
        details: { version: job.version },
      });
    });
    if (!(await this.queues.retry(queue, job.id))) throw noLongerFailed();
  }

  /**
   * Retries every failed job of `queue` in the caller's organization, as {@link retry} does each,
   * skipping those no longer failed meanwhile, recorded as one `queue.failed_retried` about the
   * organization with both counts.
   */
  async retryAll(signedIn: SignedInContext, queue: JobQueueName): Promise<RetriedFailed> {
    const { organizationId } = signedIn.membership;
    const jobs = await this.failedJobs(organizationId, queue);
    await clearGaveUp(
      this.database.db,
      queue,
      jobs.map(({ versionId }) => versionId),
    );
    let retried = 0;
    for (const { id } of jobs) if (await this.queues.retry(queue, id)) retried++;
    const counts = { retried, skipped: jobs.length - retried };
    await this.database.db.transaction(async (tx) => {
      await this.recorder.record(tx, signedIn, {
        activity: 'queue.failed_retried',
        subject: await organizationSubject(tx, organizationId),
        details: { queue, ...counts },
      });
    });
    return counts;
  }

  /**
   * Every failed job of `queue` still kept, newest first, whose version is in `organizationId` (in
   * any organization when undefined), with its version and document. Throws `503
   * queue_server_unreachable` while the queue server can't be reached.
   */
  private async failedJobs(
    organizationId: string | undefined,
    queue: JobQueueName,
  ): Promise<FailedVersionJob[]> {
    const marks = await this.queues.failed(queue);
    const start = `${kindOfQueue[queue]}-`;
    const byVersion = new Map(
      marks.flatMap((mark) => {
        const versionId = mark.id.slice(start.length);
        return mark.id.startsWith(start) && z.uuid().safeParse(versionId).success
          ? [[versionId, mark] as const]
          : [];
      }),
    );
    if (byVersion.size === 0) return [];
    const rows = await this.database.db
      .select({
        versionId: documentVersions.id,
        version: documentVersions.versionNumber,
        documentId: documents.id,
        title: documents.title,
        gaveUp: gaveUpOf[queue],
      })
      .from(documentVersions)
      .innerJoin(documents, eq(documents.id, documentVersions.documentId))
      .where(
        and(
          inArray(documentVersions.id, [...byVersion.keys()]),
          organizationId === undefined
            ? undefined
            : eq(documentVersions.organizationId, organizationId),
        ),
      );
    const found = new Map(rows.map((row) => [row.versionId, row]));
    return marks.flatMap((mark) => {
      const row = found.get(mark.id.slice(start.length));
      return row && mark.id.startsWith(start) ? [{ ...mark, ...row }] : [];
    });
  }
}

/** Whether a version gave up for good in each queue: its failed thumbnail time, or failed file text. */
const gaveUpOf: Record<JobQueueName, SQL<boolean>> = {
  thumbnails: sql<boolean>`${documentVersions.thumbnailFailedAt} is not null`,
  'file-texts': sql<boolean>`exists (select 1 from ${documentVersionTexts} where ${isFileTextOf(documentVersions.id)} and ${isNotNull(documentVersionTexts.failedAt)})`,
};

/** Clears the "gave up" mark of `queue` on each of `versionIds`, so their jobs do their work again. */
async function clearGaveUp(
  db: Queryable,
  queue: JobQueueName,
  versionIds: string[],
): Promise<void> {
  if (versionIds.length === 0) return;
  if (queue === 'thumbnails') {
    await db
      .update(documentVersions)
      .set({ thumbnailFailedAt: null })
      .where(
        and(
          inArray(documentVersions.id, versionIds),
          isNotNull(documentVersions.thumbnailFailedAt),
        ),
      );
    return;
  }
  await db
    .delete(documentVersionTexts)
    .where(
      and(
        inArray(documentVersionTexts.versionId, versionIds),
        eq(documentVersionTexts.source, 'file'),
        isNotNull(documentVersionTexts.failedAt),
      ),
    );
}
