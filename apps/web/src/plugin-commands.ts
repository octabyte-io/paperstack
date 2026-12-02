import { Problem, troubleText } from '@/form-problem';
import { createApiClient } from '@/lib/api/client';
import type { components } from '@/lib/api/schema.gen';
import { formatNumber } from '@/number-format';
import { formatAgo } from '@/time-format';

// A plugin's commands on its page in Settings → Plugins (see the glossary's Plugin command and Job
// run): the line under each button, and running one through the api. The api has the last word: a
// click it refuses is answered with its reason.

/** A button on the plugin's page, as its manifest lists it. */
export type PluginCommand = components['schemas']['PluginCommand'];

/** One job run of a plugin, as the api answers it. */
export type PluginJobRun = components['schemas']['PluginJobRun'];

/** One job's event-started runs that ended on one day, shown on one line of the past runs. */
export type PluginEventRunDay = components['schemas']['PluginEventRunDay'];

/**
 * A plugin's job runs as its page shows them: each command's latest, the live ones, the past ones,
 * and those its events started, per job per day.
 */
export type PluginJobRuns = components['schemas']['PluginJobRuns'];

/** Whether `run` is still waiting or running. */
export const isLive = (run: PluginJobRun | undefined): boolean =>
  run?.state === 'waiting' || run?.state === 'running';

/** How a run that ended came out, in a word or two. */
function outcomeOf(run: PluginJobRun): string {
  switch (run.state) {
    case 'finished_with_failures':
      return `${formatNumber(run.failedCount)} failed`;
    case 'finished':
    case 'failed':
    case 'stopped':
      return run.state;
    case 'waiting':
    case 'running':
      return 'running';
  }
}

/**
 * The line under a command's button: "Turn the plugin on to use this." while the plugin is off,
 * "Running…" while its run is live, with how many of its items were worked once they are listed
 * ("Running… 312 of 500"), else its last run's outcome ("Last run: 6 failed, 2 hours ago"), or
 * nothing when it never ran.
 */
export function commandLine(
  run: PluginJobRun | undefined,
  { on, now }: { on: boolean; now: Date },
): string | undefined {
  if (!on) return 'Turn the plugin on to use this.';
  if (!run) return undefined;
  if (isLive(run)) {
    if (run.itemCount === 0) return 'Running…';
    return `Running… ${formatNumber(run.doneCount + run.failedCount)} of ${formatNumber(run.itemCount)}`;
  }
  return `Last run: ${outcomeOf(run)}, ${formatAgo(run.endedAt ?? run.createdAt, now)}`;
}

/** When `run` ended, as a time to compare; a live one counts as not yet ended. */
const endedTime = (run: PluginJobRun): number => new Date(run.endedAt ?? run.createdAt).getTime();

/**
 * A plugin's last job run in a line, for its details panel: the newest run still going ("Read new
 * documents: running"), else the one that ended last, whether a command, an event or anything else
 * started it ("Read new documents: 2 failed, 2 hours ago"); "None yet" when it never ran one.
 */
export function lastRunLine(runs: PluginJobRuns, now: Date): string {
  const live = runs.liveRuns.at(-1);
  if (live) return `${live.jobLabel}: running`;
  const ended = [
    ...runs.commandRuns,
    ...runs.pastRuns,
    ...runs.eventRunDays.flatMap((day) => day.runs),
  ].filter((run) => !isLive(run));
  const last = ended.reduce<PluginJobRun | undefined>(
    (latest, run) => (latest && endedTime(latest) >= endedTime(run) ? latest : run),
    undefined,
  );
  if (!last) return 'None yet';
  return `${last.jobLabel}: ${outcomeOf(last)}, ${formatAgo(last.endedAt ?? last.createdAt, now)}`;
}

/** No runs at all, as the page shows a plugin's runs before (or without) the api's answer. */
export const noRuns: PluginJobRuns = {
  commandRuns: [],
  liveRuns: [],
  pastRuns: [],
  eventRunDays: [],
};

/**
 * Plugin `name`'s job runs for its page, its event-started runs grouped by the viewer's days; none
 * when the api can't say.
 */
export async function loadPluginRuns(name: string): Promise<PluginJobRuns> {
  try {
    const { data } = await createApiClient().GET('/api/v1/plugins/{name}/runs', {
      params: {
        path: { name },
        query: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
      },
    });
    return { ...noRuns, ...data };
  } catch {
    return noRuns;
  }
}

/** Each command's latest run in `runs`, by command key. */
export const commandRunsOf = (runs: PluginJobRuns): Map<string, PluginJobRun> =>
  new Map(runs.commandRuns.map((run) => [run.command ?? '', run]));

/** The statuses whose problem says in words why the click was refused. */
const worded = new Set([403, 404, 409]);

/** What a click that runs or stops something comes to: the run, or why not, to show. */
export type RunOutcome = { run: PluginJobRun } | { problem: string };

/** The outcome of a click the api answered with `answer`. */
export async function outcomeOfClick(
  answer: Promise<{ data?: PluginJobRun; error?: unknown; response: Response }>,
): Promise<RunOutcome> {
  try {
    const { data, error, response } = await answer;
    if (data) return { run: data };
    const problem = Problem.safeParse(error).data;
    return {
      problem: problem && worded.has(response.status) ? problem.detail : troubleText(error),
    };
  } catch {
    return { problem: troubleText(undefined) };
  }
}

/** Runs command `command` of plugin `name`: the run it started, or why not. */
export const runCommand = (name: string, command: string): Promise<RunOutcome> =>
  outcomeOfClick(
    createApiClient().POST('/api/v1/plugins/{name}/commands/{command}/run', {
      params: { path: { name, command } },
    }),
  );

/** Stops run `run` of plugin `name`: the run stopped, or why not. */
export const stopRun = (name: string, run: string): Promise<RunOutcome> =>
  outcomeOfClick(
    createApiClient().POST('/api/v1/plugins/{name}/runs/{run}/stop', {
      params: { path: { name, run } },
    }),
  );
