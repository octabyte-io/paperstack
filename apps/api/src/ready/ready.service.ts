import { Inject, Injectable, Logger } from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { CountStore } from '../counts/count-store.js';
import { Database } from '../database/database.js';
import { STORAGE } from '../storage/storage.module.js';

type CheckStatus = 'ok' | 'down';

export interface Readiness {
  status: CheckStatus;
  /** One entry per outside service the api uses. */
  checks: Record<string, CheckStatus>;
}

const statusOf = (up: boolean): CheckStatus => (up ? 'ok' : 'down');

/** Readiness: whether the api can reach everything it needs to do its job. */
@Injectable()
export class ReadyService {
  private readonly logger = new Logger(ReadyService.name);

  constructor(
    private readonly database: Database,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    private readonly counts: CountStore,
  ) {}

  async check(): Promise<Readiness> {
    const [database, storage, queue] = await Promise.all([
      this.database.isReachable(),
      this.storage.isReady(),
      this.counts.isReachable(),
    ]);
    // Why storage is down goes to the log only, never into the answer.
    if (!storage.ready) this.logger.error(`Storage check failed: ${storage.reason}`);
    const needed = { database: statusOf(database), storage: statusOf(storage.ready) };
    const ready = Object.values(needed).every((status) => status === 'ok');
    // The queue server is reported but never makes the api not ready: documents still open and
    // upload while it is down; only new thumbnails and file text wait for it.
    return { status: ready ? 'ok' : 'down', checks: { ...needed, queue: statusOf(queue) } };
  }
}
