import { Injectable } from '@nestjs/common';
import { jobRunLimits, jobStartLimits } from '@paperstack/limits';

/**
 * The tries, waits, time limits and caps of working plugin job runs (ADR 0080). Tests swap in shorter and
 * smaller ones (see `shortJobTimings` in `src/testing/`); the shipped app has no way to change
 * them, and neither has a plugin's manifest or an admin.
 */
@Injectable()
export class PluginJobTimings {
  /** How many times an item, or a run's listing step, is tried before it fails for good. */
  triesInAll: number = jobRunLimits.triesInAll;
  /** The wait before an item's (or listing step's) second try, doubling before each try after it. */
  firstRetryMs: number = jobRunLimits.firstRetryMs;
  /** The most items a listing step may give one run; more fails the run. */
  mostItems: number = jobRunLimits.mostItems;
  /**
   * The most runs of one plugin waiting or running in one organization at once: past it, starting
   * another (from the plugin's code, or a command click) is refused with "Too many runs waiting".
   * A start answering a live run by its dedupe key never counts.
   */
  mostLiveRuns: number = jobStartLimits.mostLiveRuns;
  /**
   * How long one try of an item may take: then its `ctx.signal` fires, the try counts as failed,
   * its slot frees and its late result is ignored.
   */
  itemLimitMs = 30_000;
  /** How long one try of a run's listing step may take, as {@link itemLimitMs} for an item. */
  listingLimitMs = 300_000;
  /**
   * How long a try past its limit gets to stop before its plugin's process is restarted, failing
   * any other try running in it. (A plugin's event handler gets 5 seconds, ADR 0078.)
   */
  stopGraceMs = 10_000;
}
