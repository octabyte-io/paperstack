import { Injectable, Logger } from '@nestjs/common';
import { lte } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { DailySweep } from '../clock/daily-sweep.js';
import { Database } from '../database/database.js';
import { passwordResets, sessions } from '../database/schema/index.js';

/**
 * Deletes ended sessions and expired reset links, so the tables don't grow forever: once when the
 * api starts, then once a day. Either is refused anyway; this only clears it out.
 */
@Injectable()
export class SessionSweep extends DailySweep {
  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
  ) {
    super(new Logger('Sessions'), 'Deleting ended sessions and reset links failed');
  }

  protected async sweep(): Promise<void> {
    const now = this.clock.now();
    await this.database.db.delete(sessions).where(lte(sessions.expiresAt, now));
    await this.database.db.delete(passwordResets).where(lte(passwordResets.expiresAt, now));
  }
}
