import { readSettings } from './settings';
import type { WebLog } from './web-log';

/**
 * Stops the server when any setting is missing or invalid: one `error` line listing every problem
 * (JSON in the built image), then exit 1.
 */
export function checkSettingsAtBoot(
  env: NodeJS.ProcessEnv,
  log: WebLog,
  exit: (code: number) => void = (code) => process.exit(code),
): void {
  const result = readSettings(env);
  if (result.ok) return;
  log('error', 'Settings', `Invalid settings: ${result.problems.join('; ')}`, {});
  exit(1);
}
