import { createApiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/schema.gen';
import { isLive, outcomeOfClick, type PluginJobRun, type RunOutcome } from '@/plugin-commands';

// A job run's details panel on its plugin's page (see the glossary's Job run): its failed items,
// all of them as CSV, and "Try the failed ones again". The api has the last word: a retry it
// refuses is answered with its reason.

/** One job run with its first 100 failed items, as the api answers it. */
export type PluginJobRunDetails = components['schemas']['PluginJobRunDetails'];

/** Run `run` of plugin `name` with its first failed items; none when the api can't say. */
export async function loadRunDetails(
  name: string,
  run: string,
): Promise<PluginJobRunDetails | undefined> {
  try {
    const { data } = await createApiClient().GET('/api/v1/plugins/{name}/runs/{run}', {
      params: { path: { name, run } },
    });
    return data;
  } catch {
    return undefined;
  }
}

/** Where run `run` of plugin `name`'s failed items download as CSV. */
export const failedItemsCsvPath = (name: string, run: string) =>
  `/api/v1/plugins/${encodeURIComponent(name)}/runs/${encodeURIComponent(run)}/failed-items/download`;

/** Whether "Try the failed ones again" is offered for `run`: it ended with failed items. */
export const mayRetry = (run: PluginJobRun): boolean => !isLive(run) && run.failedCount > 0;

/** Tries the failed items of run `run` of plugin `name` again: the new run, or why not. */
export const retryRun = (name: string, run: string): Promise<RunOutcome> =>
  outcomeOfClick(
    createApiClient().POST('/api/v1/plugins/{name}/runs/{run}/retry', {
      params: { path: { name, run } },
    }),
  );
