import { Injectable, Logger } from '@nestjs/common';
import { Clock } from '../clock/clock.js';
import { DailySweep } from '../clock/daily-sweep.js';
import { TrashService, trashKeepsFor } from './trash.service.js';

/**
 * Deletes for good every document left in the trash for longer than it keeps them, so the trash
 * doesn't grow forever and storage space is freed: once when the api starts, then once a day.
 */
@Injectable()
export class TrashSweep extends DailySweep {
  constructor(
    private readonly trash: TrashService,
    private readonly clock: Clock,
  ) {
    super(new Logger('Trash'), 'Deleting documents left in the trash failed');
  }

  protected async sweep(): Promise<void> {
    const cutoff = new Date(this.clock.now().getTime() - trashKeepsFor);
    await this.trash.cleanUp(cutoff);
  }
}
