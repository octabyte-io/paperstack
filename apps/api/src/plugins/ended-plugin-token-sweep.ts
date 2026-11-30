import { Injectable, Logger } from '@nestjs/common';
import { inArray, isNotNull, lt, or } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { DailySweep } from '../clock/daily-sweep.js';
import { Database } from '../database/database.js';
import { pluginTokens } from '../database/schema/index.js';

/** Tokens deleted in one transaction, so a large clean-up never holds one huge lock. */
const batchSize = 1_000;

/**
 * Deletes every plugin token that ended or expired, once when the api starts, then once a day;
 * working tokens are never touched. Plugin tokens are shown nowhere (ADR 0072), so nothing keeps an
 * ended one. How many went is written to the server log, never to the audit log.
 */
@Injectable()
export class EndedPluginTokenSweep extends DailySweep {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {
    super(new Logger('Plugins'), 'Deleting ended plugin tokens failed');
  }

  protected async sweep(): Promise<void> {
    const now = this.clock.now();
    let deleted = 0;
    for (;;) {
      const inBatch = await this.deleteBatch(now);
      deleted += inBatch;
      if (inBatch < batchSize) break;
    }
    this.logger.log(`Deleted ${String(deleted)} ended plugin tokens`);
  }

  /** Deletes up to one batch of tokens that ended, or expired before `now`. */
  private async deleteBatch(now: Date): Promise<number> {
    const ended = this.database.db
      .select({ id: pluginTokens.id })
      .from(pluginTokens)
      .where(or(lt(pluginTokens.expiresAt, now), isNotNull(pluginTokens.endedAt)))
      .limit(batchSize);
    const result = await this.database.db
      .delete(pluginTokens)
      .where(inArray(pluginTokens.id, ended));
    return result.rowCount ?? 0;
  }
}
