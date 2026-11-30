import { Inject, Injectable, Logger } from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { and, eq, inArray, lt, lte } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { day } from '../clock/days.js';
import { RepeatedSweep } from '../clock/repeated-sweep.js';
import { Database } from '../database/database.js';
import { documentExports } from '../database/schema/index.js';
import { STORAGE } from '../storage/storage.module.js';
import { exportStorageKey } from '../storage/storage-keys.js';
import { ExportTimings } from './export-timings.js';

/** How long an export's record is kept once it is over, counted from when it finished (ADR 0142). */
const recordKeptFor = 30 * day;

/** Exports handled in one go. */
const batchSize = 100;

/** An export the clean-up deletes the ZIP of. */
interface Swept {
  id: string;
  organizationId: string;
}

/**
 * The worker's clean-up of exports past their time (ADR 0142), once when it starts, then every
 * hour: a ready export whose keep-until has come has its ZIP deleted from storage and becomes
 * `expired`, and an expired, cancelled or failed export finished 30 days ago is removed, with
 * whatever is still stored under its key (a cancelled export's ZIP the api could not delete). A
 * ZIP that fails to delete is logged and its export left as it was, to be tried again next time.
 */
@Injectable()
export class ExportSweep extends RepeatedSweep {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    timings: ExportTimings,
  ) {
    super(new Logger('Exports'), 'Cleaning up old exports failed', timings.sweepEveryMs);
  }

  protected async sweep(): Promise<void> {
    const now = this.clock.now();
    await this.inBatches(
      () =>
        this.database.db
          .select({ id: documentExports.id, organizationId: documentExports.organizationId })
          .from(documentExports)
          .where(and(eq(documentExports.state, 'ready'), lte(documentExports.keepUntil, now)))
          .limit(batchSize),
      (ids) =>
        this.database.db
          .update(documentExports)
          .set({ state: 'expired' })
          .where(and(inArray(documentExports.id, ids), eq(documentExports.state, 'ready'))),
    );
    const cutoff = new Date(now.getTime() - recordKeptFor);
    await this.inBatches(
      () =>
        this.database.db
          .select({ id: documentExports.id, organizationId: documentExports.organizationId })
          .from(documentExports)
          .where(
            and(
              inArray(documentExports.state, ['expired', 'cancelled', 'failed']),
              lt(documentExports.finishedAt, cutoff),
            ),
          )
          .limit(batchSize),
      (ids) =>
        this.database.db
          .delete(documentExports)
          .where(
            and(
              inArray(documentExports.id, ids),
              inArray(documentExports.state, ['expired', 'cancelled', 'failed']),
            ),
          ),
    );
  }

  /**
   * Takes the exports `find` answers, a batch at a time, deletes each one's ZIP and then `settle`s
   * those whose ZIP is gone; stops at a batch where nothing could be settled, so a ZIP that keeps
   * failing to delete can't hold the sweep in a loop.
   */
  private async inBatches(
    find: () => Promise<Swept[]>,
    settle: (ids: string[]) => Promise<unknown>,
  ): Promise<void> {
    for (;;) {
      const batch = await find();
      const gone: string[] = [];
      for (const { id, organizationId } of batch) {
        try {
          await this.storage.delete(exportStorageKey(organizationId, id));
          gone.push(id);
        } catch (error) {
          this.logger.error(`Could not delete the ZIP of export ${id}: ${String(error)}`);
        }
      }
      if (gone.length > 0) await settle(gone);
      if (batch.length < batchSize || gone.length < batch.length) return;
    }
  }
}
