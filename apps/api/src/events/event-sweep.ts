import { Injectable, Logger } from '@nestjs/common';
import { inArray, lt } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { DailySweep } from '../clock/daily-sweep.js';
import { day } from '../clock/days.js';
import { Database } from '../database/database.js';
import { events } from '../database/schema/index.js';

/** How many days a finished event is kept (see the ADR on keeping events); there is no setting. */
export const eventKeepDays = 30;

/** Events deleted in one transaction, so a large clean-up never holds one huge lock. */
const batchSize = 10_000;

/**
 * Deletes finished events (done or failed for every handler) older than {@link eventKeepDays}, with
 * their done marks, once when the api starts, then once a day. An event some handler still has to
 * do is never deleted, however old. Audit entries and documents are never touched: the event holds
 * their ids as plain values. How many went is written to the server log, never to the audit log.
 */
@Injectable()
export class EventSweep extends DailySweep {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {
    super(new Logger('Events'), 'Deleting finished events failed');
  }

  protected async sweep(): Promise<void> {
    const cutoff = new Date(this.clock.now().getTime() - eventKeepDays * day);
    let deleted = 0;
    for (;;) {
      const inBatch = await this.deleteBatch(cutoff);
      deleted += inBatch;
      if (inBatch < batchSize) break;
    }
    this.logger.log(
      `Deleted ${String(deleted)} finished events older than ${String(eventKeepDays)} days`,
    );
  }

  /** Deletes up to one batch of events finished before `cutoff` (their done marks go with them). */
  private async deleteBatch(cutoff: Date): Promise<number> {
    const oldest = this.database.db
      .select({ id: events.id })
      .from(events)
      .where(lt(events.finishedAt, cutoff))
      .limit(batchSize);
    const result = await this.database.db.delete(events).where(inArray(events.id, oldest));
    return result.rowCount ?? 0;
  }
}
