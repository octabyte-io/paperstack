import { Injectable, Logger } from '@nestjs/common';

/**
 * Whether the api is held off for a restore (ADR 0147): while it is, people, access tokens and
 * plugins are answered `503 being_restored`. Each hold lasts until its holder lets go, and the
 * api is back to normal once every holder has.
 */
@Injectable()
export class RestoringMode {
  private holds = 0;
  private readonly logger = new Logger('Restoring');

  /** Whether any holder holds the api off now. */
  get heldOff(): boolean {
    return this.holds > 0;
  }

  /** Holds the api off until the `letGo` it answers is called (calling it again does nothing). */
  holdOff(): () => void {
    this.holds += 1;
    if (this.holds === 1) this.logger.log('Held off for a restore: answering “being restored”');
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.holds -= 1;
      if (this.holds === 0) this.logger.log('Back to normal: the restore let go');
    };
  }
}
