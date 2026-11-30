import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { repeat } from '../clock/repeat.js';
import { Database } from '../database/database.js';

/** How often the worker checks its database is the one it started on, and how it ends itself. */
export interface WhenDatabaseReplaced {
  checkMs: number;
  /** Ends the worker, letting its running jobs finish first. */
  end: () => void;
}

/** Injection token of {@link WhenDatabaseReplaced} (tests swap in a stand-in). */
export const WHEN_DATABASE_REPLACED = Symbol('WhenDatabaseReplaced');

/** The worker's own: a check every 5 seconds, ending as `docker compose stop` would (SIGTERM). */
export const whenDatabaseReplaced: WhenDatabaseReplaced = {
  checkMs: 5000,
  end: () => process.kill(process.pid, 'SIGTERM'),
};

/**
 * Ends the worker once a restore has swapped the restored database in for the one it started on
 * (ADR 0147). Its connections come back on their own to the database of the same name, so it
 * would otherwise go on with the plugins it loaded before the restore (a restored plugins folder
 * unseen). It notes the database's id as it starts and checks it every few seconds; once it
 * differs, the worker ends, its running jobs finishing first, and Compose's restart starts it
 * again, which waits for the api's upgrade and loads the restored plugins. A database away for a
 * moment (restarting, or in the swap itself) is checked again later.
 */
@Injectable()
export class DatabaseReplacedWatch implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Worker');
  private startedOn: string | undefined;
  private stopChecking: (() => void) | undefined;
  /** Checks can overlap when the database is slow to answer: only the first that sees a change ends the worker. */
  private ended = false;

  constructor(
    private readonly database: Database,
    @Inject(WHEN_DATABASE_REPLACED) private readonly when: WhenDatabaseReplaced,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.startedOn = await this.databaseId();
    this.stopChecking = repeat(() => void this.check(), this.when.checkMs);
  }

  onModuleDestroy(): void {
    this.stopChecking?.();
  }

  /** The id Postgres gives the database the worker's connections reach by name. */
  private async databaseId(): Promise<string> {
    const { rows } = await this.database.db.execute<{ id: string }>(
      sql`select oid::text as id from pg_database where datname = current_database()`,
    );
    return rows[0]?.id ?? '';
  }

  private async check(): Promise<void> {
    let now: string;
    try {
      now = await this.databaseId();
    } catch {
      return;
    }
    if (now === this.startedOn || this.ended) return;
    this.ended = true;
    this.stopChecking?.();
    this.logger.warn(
      'The database was replaced by a restore: ending, for Compose to start the worker again on it',
    );
    this.when.end();
  }
}
