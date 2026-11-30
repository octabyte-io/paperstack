import { Injectable, Logger } from '@nestjs/common';
import { and, inArray, lt, notInArray } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { DailySweep } from '../clock/daily-sweep.js';
import { day } from '../clock/days.js';
import { Database } from '../database/database.js';
import { liveJobRunStates, pluginJobRuns } from '../database/schema/index.js';

/** How many days a final job run is kept after it ends (ADR 0075); there is no setting. */
const jobRunKeepDays = 30;

/**
 * Runs deleted in one transaction. Kept small because each run takes its items with it, and a run
 * can keep up to 100,000 failed items.
 */
const batchSize = 100;

/**
 * Deletes final job runs (finished, finished with failures, failed or stopped) that ended more
 * than {@link jobRunKeepDays} ago, with their items, once when the api starts, then once a day. A
 * waiting or running run is never deleted, however old. How many went is written to the server
 * log, never to the audit log.
 */
@Injectable()
export class PluginJobRunSweep extends DailySweep {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {
    super(new Logger('Plugins'), 'Deleting old plugin job runs failed');
  }

  protected async sweep(): Promise<void> {
    const cutoff = new Date(this.clock.now().getTime() - jobRunKeepDays * day);
    let deleted = 0;
    for (;;) {
      const inBatch = await this.deleteBatch(cutoff);
      deleted += inBatch;
      if (inBatch < batchSize) break;
    }
    this.logger.log(
      `Deleted ${String(deleted)} plugin job runs that ended more than ${String(jobRunKeepDays)} days ago`,
    );
  }

  /** Deletes up to one batch of final runs that ended before `cutoff` (their items go with them). */
  private async deleteBatch(cutoff: Date): Promise<number> {
    const ended = this.database.db
      .select({ id: pluginJobRuns.id })
      .from(pluginJobRuns)
      .where(
        and(
          lt(pluginJobRuns.endedAt, cutoff),
          notInArray(pluginJobRuns.state, [...liveJobRunStates]),
        ),
      )
      .limit(batchSize);
    const result = await this.database.db
      .delete(pluginJobRuns)
      .where(inArray(pluginJobRuns.id, ended));
    return result.rowCount ?? 0;
  }
}
