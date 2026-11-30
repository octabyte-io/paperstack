import { Inject, Injectable, Logger } from '@nestjs/common';
import { inArray, lt, sql } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { DailySweep } from '../clock/daily-sweep.js';
import { day } from '../clock/days.js';
import { Database } from '../database/database.js';
import { auditEntries } from '../database/schema/index.js';

/** The days of audit entries the api keeps (`AUDIT_LOG_KEEP_DAYS`); `undefined` keeps them forever. */
export const AUDIT_LOG_KEEP_DAYS = Symbol('AuditLogKeepDays');

/** Entries deleted in one transaction, so a large clean-up never holds one huge lock. */
const batchSize = 10_000;

/**
 * Deletes audit entries older than `AUDIT_LOG_KEEP_DAYS`, once when the api starts, then once a
 * day; does nothing while the setting is empty (ADR 0030). How many went is written to the server
 * log, never to the audit log.
 */
@Injectable()
export class AuditSweep extends DailySweep {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    @Inject(AUDIT_LOG_KEEP_DAYS) private readonly keepDays: number | undefined,
  ) {
    super(new Logger('Audit'), 'Deleting old audit entries failed');
  }

  protected async sweep(): Promise<void> {
    if (this.keepDays === undefined) return;
    const cutoff = new Date(this.clock.now().getTime() - this.keepDays * day);
    let deleted = 0;
    for (;;) {
      const inBatch = await this.deleteBatch(cutoff);
      deleted += inBatch;
      if (inBatch < batchSize) break;
    }
    this.logger.log(
      `Deleted ${String(deleted)} audit entries older than ${String(this.keepDays)} days (AUDIT_LOG_KEEP_DAYS)`,
    );
  }

  /**
   * Deletes up to one batch of entries from before `cutoff`, answering how many. The database lets
   * them go only in a transaction that turned on the cleanup setting.
   */
  private deleteBatch(cutoff: Date): Promise<number> {
    return this.database.db.transaction(async (tx) => {
      await tx.execute(sql`set local paperstack.audit_cleanup = 'on'`);
      const oldest = tx
        .select({ id: auditEntries.id })
        .from(auditEntries)
        .where(lt(auditEntries.happenedAt, cutoff))
        .limit(batchSize);
      const result = await tx.delete(auditEntries).where(inArray(auditEntries.id, oldest));
      return result.rowCount ?? 0;
    });
  }
}
