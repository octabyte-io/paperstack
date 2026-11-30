import { Inject, Injectable, Logger } from '@nestjs/common';

/** Injection token of how the api's process ends: `process.exit` (tests swap in a stand-in). */
export const PROCESS_EXIT = Symbol('ProcessExit');

/** Ends the api's process with `code`. */
export type ProcessExit = (code: number) => void;

/**
 * Restarts the api on purpose (ADR 0151): its process ends, and Compose's `restart:
 * unless-stopped` starts it again, so that start runs the migrations, remakes the plugin logins
 * and loads the plugins afresh, as at the end of a restore.
 */
@Injectable()
export class ApiRestart {
  private readonly logger = new Logger('Restoring');

  constructor(@Inject(PROCESS_EXIT) private readonly exit: ProcessExit) {}

  /** Ends the api's process now, as asked through the local-only door. */
  now(): void {
    this.logger.log('Restarting on purpose, as asked through the local-only door');
    this.exit(0);
  }
}
