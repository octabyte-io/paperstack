import { and, inArray, ne, type SQL, sql } from 'drizzle-orm';
import type { Transaction } from '../database/database.js';
import {
  type jobRunStops,
  liveJobRunStates,
  pluginJobItems,
  pluginJobRuns,
} from '../database/schema/index.js';

// The cut-off of job runs (ADR 0079), the same for Stop, turning a plugin off and a new version
// that no longer lists a job: each live run becomes stopped at once in the caller's transaction.
// The item in progress is cut off at once: a NOTIFY on `jobRunsStoppedChannel`, sent as the
// transaction commits, has the worker fire its `ctx.signal` (as its time limit would) and ignore
// its late result, since its run is no longer running. A retry waiting in the plugin's queue is
// dropped: the worker leaves a run no longer live as it is.

/** The Postgres channel told each time job runs are stopped (no payload: the worker looks). */
export const jobRunsStoppedChannel = 'plugin_job_runs_stopped';

/** Why runs are stopped, and the person who clicked Stop when one did. */
export interface JobRunStop {
  why: (typeof jobRunStops)[number];
  by: string | null;
}

/**
 * Stops every waiting or running run `where` picks, in `tx`, ended at `now`: done items are kept
 * only as their count and items not worked yet are dropped, failed ones kept with their error.
 * Answers the ids of the runs stopped; the worker hears of them once `tx` commits.
 */
export async function stopJobRuns(
  tx: Transaction,
  where: SQL,
  { why, by }: JobRunStop,
  now: Date,
): Promise<string[]> {
  const stopped = await tx
    .update(pluginJobRuns)
    .set({ state: 'stopped', stoppedWhy: why, stoppedBy: by, endedAt: now })
    .where(and(where, inArray(pluginJobRuns.state, liveJobRunStates)))
    .returning({ id: pluginJobRuns.id });
  const ids = stopped.map(({ id }) => id);
  if (ids.length > 0) {
    await tx
      .delete(pluginJobItems)
      .where(and(inArray(pluginJobItems.runId, ids), ne(pluginJobItems.state, 'failed')));
    await tx.execute(sql`select pg_notify(${jobRunsStoppedChannel}, '')`);
  }
  return ids;
}
