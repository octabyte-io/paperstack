import type { INestApplication } from '@nestjs/common';
import { DatabaseRefusedError } from './database/database-check.js';
import { DatabaseStartFailedError } from './database/start-failures.js';
import { type RunOptions, runStart } from './run-start.js';
import { InvalidSettingsError } from './settings/settings.js';
import { startApi } from './start-api.js';
import { StorageUnusableError } from './storage/storage.module.js';

/** What `runApi` adds to `startApi`'s options: where it prints and how it exits. */
type RunApiOptions = NonNullable<Parameters<typeof startApi>[1]> & RunOptions;

/**
 * Starts the api as its container does (`runStart`): a failure it knows (its settings, its
 * database, its storage) is told in plain words.
 */
export function runApi(
  env: NodeJS.ProcessEnv,
  { print, exit, ...options }: RunApiOptions = {},
): Promise<INestApplication | undefined> {
  return runStart(
    () => startApi(env, options),
    [InvalidSettingsError, DatabaseStartFailedError, DatabaseRefusedError, StorageUnusableError],
    { print, exit },
  );
}
