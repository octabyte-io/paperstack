import { describe, expect, it } from 'vitest';
import { PluginJobTimings } from './plugin-job-timings.js';

describe('the shipped timings of plugin job runs', () => {
  it('tries each item and listing step 5 times, waiting 30 seconds and doubling, and caps a run at 100,000 items', () => {
    const { triesInAll, firstRetryMs, mostItems } = new PluginJobTimings();

    expect({ triesInAll, firstRetryMs, mostItems }).toEqual({
      triesInAll: 5,
      firstRetryMs: 30_000,
      mostItems: 100_000,
    });
  });
  it('lets one plugin have at most 1,000 runs waiting or running in one organization', () => {
    expect(new PluginJobTimings().mostLiveRuns).toBe(1000);
  });
  it('gives an item 30 seconds a try and a listing step 5 minutes, then 10 seconds to stop before its process is restarted', () => {
    const { itemLimitMs, listingLimitMs, stopGraceMs } = new PluginJobTimings();

    expect({ itemLimitMs, listingLimitMs, stopGraceMs }).toEqual({
      itemLimitMs: 30_000,
      listingLimitMs: 300_000,
      stopGraceMs: 10_000,
    });
  });
});
