import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { StorageProvider } from '@paperstack/storage';
import { asc, eq, gt } from 'drizzle-orm';
import { Clock } from '../clock/clock.js';
import { repeat } from '../clock/repeat.js';
import { tryBackupLockShared } from '../database/backup-lock.js';
import { Database, type Transaction } from '../database/database.js';
import { filesToDelete } from '../database/schema/index.js';
import { STORAGE } from '../storage/storage.module.js';

/**
 * Injection token of how often, in milliseconds, the clean-up tries the files still waiting to be
 * deleted (5 minutes). Tests swap in a shorter time (see `swapProviders` in `src/testing/`); the
 * shipped app has no switch.
 */
export const FILE_DELETES_EVERY = Symbol('FileDeletesEvery');

/** Listed files read and deleted in one go. */
const batchSize = 100;

/**
 * Files waiting to be deleted (ADR 0129). Whatever removes the rows naming stored files lists
 * their keys in the same transaction instead of deleting them, then asks for a clean-up soon. The
 * clean-up, also run when the api starts and then every 5 minutes, deletes the listed files
 * from storage and takes each off the list; one that fails to delete is logged and stays listed,
 * to be tried again on the next run. While a backup or a restore holds the backup database lock it
 * deletes nothing, so a backup always finds the files its database copy names; it catches up on
 * the first run after.
 */
@Injectable()
export class FilesToDelete implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Files');
  private stop: (() => void) | undefined;
  /** The run going on now, if any. */
  private running: Promise<void> | undefined;
  /** Whether another run was asked for while one was going on. */
  private again = false;

  constructor(
    private readonly database: Database,
    private readonly clock: Clock,
    @Inject(STORAGE) private readonly storage: StorageProvider,
    @Inject(FILE_DELETES_EVERY) private readonly every: number,
  ) {}

  /** Starts the first run in the background, so a long list never holds up the api's start. */
  onApplicationBootstrap(): void {
    void this.run();
    this.stop = repeat(() => void this.run(), this.every);
  }

  /** Puts `keys` on the list inside `tx`, so they are listed exactly when their rows go. */
  async list(tx: Transaction, keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    const listedAt = this.clock.now();
    await tx
      .insert(filesToDelete)
      .values(keys.map((key) => ({ key, listedAt })))
      .onConflictDoNothing();
  }

  /**
   * Starts a clean-up in the background, once the change that listed files has been committed;
   * nobody waits for it.
   */
  deleteSoon(): void {
    void this.run();
  }

  /** Stops the timed runs and lets a run going on now finish. */
  async onModuleDestroy(): Promise<void> {
    this.stop?.();
    await this.running;
  }

  /**
   * One clean-up, logged if it fails: the next one catches up. One run at a time: a run asked for
   * during another follows it, once.
   */
  private run(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          await this.deleteListed();
        } while (this.askedAgain());
      } catch (error) {
        this.logger.error(`Deleting files waiting to be deleted failed: ${String(error)}`);
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  /** Whether another run was asked for during this one, forgetting that it was. */
  private askedAgain(): boolean {
    const again = this.again;
    this.again = false;
    return again;
  }

  /** Deletes every listed file, by key order, unless a backup holds the backup database lock. */
  private async deleteListed(): Promise<void> {
    const release = await tryBackupLockShared(this.database);
    if (!release) {
      this.logger.log('Files waiting to be deleted are kept until the backup ends');
      return;
    }
    try {
      let after = '';
      for (;;) {
        const listed = await this.database.db
          .select({ key: filesToDelete.key })
          .from(filesToDelete)
          .where(gt(filesToDelete.key, after))
          .orderBy(asc(filesToDelete.key))
          .limit(batchSize);
        await Promise.all(listed.map(({ key }) => this.deleteFile(key)));
        const last = listed.at(-1);
        if (!last || listed.length < batchSize) return;
        after = last.key;
      }
    } finally {
      await release();
    }
  }

  /** Deletes one listed file and takes it off the list, or logs it and leaves it listed. */
  private async deleteFile(key: string): Promise<void> {
    try {
      await this.storage.delete(key);
    } catch (error) {
      this.logger.error(
        `Could not delete the stored file under key ${key}; it stays waiting to be deleted and is tried again later. ${String(error)}`,
      );
      return;
    }
    await this.database.db.delete(filesToDelete).where(eq(filesToDelete.key, key));
  }
}
