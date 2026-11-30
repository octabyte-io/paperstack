import type { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import { errorFrames, errorText } from '../logging/logged-error.js';
import type { ErrorReporter } from './error-reporter.js';

/** Where crashes are heard and how the app stops: the real process unless a test passes its own. */
interface CrashHooks {
  process?: Pick<EventEmitter, 'on'>;
  exit?: (code: number) => void;
}

/**
 * Reports the crashes nobody caught (ADR 0127), an `uncaughtException` or an
 * `unhandledRejection`: writes one `fatal` line (the error cleaned, ADR 0130), sends one report
 * (waiting at most 2 seconds for it), then exits 1, as Node itself would. A second crash while the
 * first is reported changes nothing.
 */
export function reportCrashes(
  reporter: ErrorReporter,
  { process: on = process, exit = (code) => process.exit(code) }: CrashHooks = {},
): void {
  const logger = new Logger('Crash');
  let crashed = false;
  const crash = (error: unknown) => {
    if (crashed) return;
    crashed = true;
    logger.fatal(`Crashed: ${errorText(error)}`, errorFrames(error));
    void reporter.reportCrash(error).finally(() => {
      exit(1);
    });
  };
  on.on('uncaughtException', crash);
  on.on('unhandledRejection', crash);
}
