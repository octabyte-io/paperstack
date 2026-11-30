import { Injectable, Logger } from '@nestjs/common';
import { inArray, lt, or } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { DailySweep } from '../clock/daily-sweep.js';
import { day } from '../clock/days.js';
import { Database } from '../database/database.js';
import { accessTokens } from '../database/schema/index.js';

/** How many days an ended token stays (greyed in the lists) before it is deleted. */
const endedKeepDays = 30;

/** Tokens deleted in one transaction, so a large clean-up never holds one huge lock. */
const batchSize = 1_000;

/**
 * Deletes access tokens that ended (expired or revoked) more than {@link endedKeepDays} days ago,
 * once when the api starts, then once a day; working tokens are never touched. Audit entries name a
 * token by plain id, name and hint, so its history is still found after the row is gone. How many
 * went is written to the server log, never to the audit log.
 */
@Injectable()
export class EndedTokenSweep extends DailySweep {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {
    super(new Logger('Access tokens'), 'Deleting ended access tokens failed');
  }

  protected async sweep(): Promise<void> {
    const cutoff = new Date(this.clock.now().getTime() - endedKeepDays * day);
    let deleted = 0;
    for (;;) {
      const inBatch = await this.deleteBatch(cutoff);
      deleted += inBatch;
      if (inBatch < batchSize) break;
    }
    this.logger.log(
      `Deleted ${String(deleted)} access tokens that ended more than ${String(endedKeepDays)} days ago`,
    );
  }

  /** Deletes up to one batch of tokens that ended before `cutoff`. */
  private async deleteBatch(cutoff: Date): Promise<number> {
    const ended = this.database.db
      .select({ id: accessTokens.id })
      .from(accessTokens)
      .where(or(lt(accessTokens.expiresAt, cutoff), lt(accessTokens.revokedAt, cutoff)))
      .limit(batchSize);
    const result = await this.database.db
      .delete(accessTokens)
      .where(inArray(accessTokens.id, ended));
    return result.rowCount ?? 0;
  }
}
