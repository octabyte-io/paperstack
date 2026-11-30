// `ctx.jobs.start` in the test environment, refusing and throwing exactly where the real runtime
// does (ADR 0075, ADR 0080): from `onInstall`, `onDisable` and inside a job it always throws; else
// the job must be one the manifest lists, its input plain JSON of at most the shared limit, and its
// dedupe key text of a length the shared limit allows. A start whose key matches a live run
// answers that run; past the cap of live runs it throws "Too many runs waiting".
import { jobStartLimits, notPlainAt } from '@paperstack/limits';

import { type JobStarter, type JsonValue, tooManyRuns } from '../plugin.js';
import type { JobRuns, JobRunStartedHow } from './job-runs.js';

/** A `ctx.jobs` whose every start throws `message`. */
const refusingStarts = (message: string): JobStarter => ({
  start: () => Promise.reject(new Error(message)),
});

/** `ctx.jobs` of a hook: only `onEnable` starts jobs. */
export const hookStartsRefused = (hook: string): JobStarter =>
  refusingStarts(
    `ctx.jobs.start can’t be used in ${hook}: a plugin starts its jobs from an event handler or onEnable.`,
  );

/** `ctx.jobs` inside a job. */
export const jobStartsRefused: JobStarter = refusingStarts('A job can’t start a job.');

/** The id of the run `ctx.jobs.start(job, input, options)` starts or answers; throws why not. */
function started(
  runs: JobRuns,
  jobs: readonly string[],
  how: JobRunStartedHow,
  [job, input = null, options = {}]: readonly [unknown, unknown?, unknown?],
): string {
  if (typeof job !== 'string' || job === '') {
    throw new Error('ctx.jobs.start needs the key of one of the manifest’s jobs.');
  }
  const where = notPlainAt(input, 'input');
  if (where) {
    throw new Error(
      `The job’s input must be plain JSON (text, numbers, true or false, null, lists and plain objects); ${where} isn’t.`,
    );
  }
  const { longestKey, mostInputBytes } = jobStartLimits;
  const { key } = (options ?? {}) as { key?: unknown };
  if (key !== undefined && (typeof key !== 'string' || key === '' || key.length > longestKey)) {
    throw new Error(
      `The key of a job start must be text of 1 to ${String(longestKey)} characters.`,
    );
  }
  if (!jobs.includes(job)) throw new Error(`The plugin’s manifest lists no job ${job}.`);
  if (Buffer.byteLength(JSON.stringify(input)) > mostInputBytes) {
    throw new Error(
      `The job’s input is over ${String(mostInputBytes / 1024)} KB; pass ids, not whole documents.`,
    );
  }
  return runs.start(
    { job, input: input as JsonValue, key: key ?? null, startedHow: how },
    () => new Error(tooManyRuns),
  );
}

/** `ctx.jobs` of an event handler (`event`) or of `onEnable` (`turn_on`), saving into `runs`. */
export const jobStarter = (
  runs: JobRuns,
  jobs: readonly string[],
  how: JobRunStartedHow,
): JobStarter => ({
  start: (...args: readonly [unknown, unknown?, unknown?]) => {
    // Started at once, as the plugin calls it, so its starts keep their order.
    try {
      return Promise.resolve(started(runs, jobs, how, args));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  },
});
