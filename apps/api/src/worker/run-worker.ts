import { DatabaseRefusedError } from '../database/database-check.js';
import { type RunOptions, runStart } from '../run-start.js';
import { InvalidSettingsError } from '../settings/settings.js';
import { type RunningWorker, startWorker } from '../start-worker.js';

/** What `runWorker` adds to `startWorker`'s options: where it prints and how it exits. */
type RunWorkerOptions = NonNullable<Parameters<typeof startWorker>[1]> & RunOptions;

/**
 * Starts the worker as its container does (`runStart`): a failure it knows (its settings, a
 * database it refuses) is told in plain words.
 */
export function runWorker(
  env: NodeJS.ProcessEnv,
  { print, exit, ...options }: RunWorkerOptions = {},
): Promise<RunningWorker | undefined> {
  return runStart(() => startWorker(env, options), [InvalidSettingsError, DatabaseRefusedError], {
    print,
    exit,
  });
}
