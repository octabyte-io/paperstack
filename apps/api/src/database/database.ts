import { errorText } from '../logging/logged-error.js';
import { Logger, type OnModuleDestroy } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';

const checkTimeoutMs = 2000;

/** A transaction opened with `db.transaction`, for service methods that can join a caller's. */
export type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

/** The connection pool or a caller's transaction: what a query that may join one runs on. */
export type Queryable = Transaction | NodePgDatabase;

/** The api's connection pool to Postgres, used through Drizzle. */
export class Database implements OnModuleDestroy {
  private readonly logger = new Logger(Database.name);
  private readonly pool: pg.Pool;
  readonly db: NodePgDatabase;

  constructor(private readonly databaseUrl: string) {
    // No time limits on the pool: they would cut off every query, and every wait for a free
    // connection, such as a change waiting its turn behind a colleague's or a large bulk write on a
    // busy server. Only `isReachable` is time-boxed.
    this.pool = new pg.Pool({ connectionString: databaseUrl });
    // An idle connection that drops (e.g. the database restarts) emits here; unhandled it would crash the api.
    this.pool.on('error', (error) => {
      this.logger.warn(`Idle database connection lost: ${error.message}`);
    });
    this.db = drizzle({ client: this.pool });
  }

  /** True when the database answers a query within about two seconds. The reason for a failure goes to the log only. */
  async isReachable(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`no answer within ${String(checkTimeoutMs)} ms`));
      }, checkTimeoutMs);
    });
    try {
      await Promise.race([this.db.execute(sql`select 1`), timeout]);
      return true;
    } catch (error) {
      this.logger.error(`Database check failed: ${errorText(error)}`);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Listens for `NOTIFY` on `channel` over a connection of its own (outside the pool), calling
   * `onNotify` for each. If the connection is lost, `onLost` is called once and nothing more is
   * heard. Answers the function that stops listening.
   */
  async listen(
    channel: string,
    onNotify: () => void,
    onLost: (error: Error) => void,
  ): Promise<() => Promise<void>> {
    const client = new pg.Client({ connectionString: this.databaseUrl });
    client.on('notification', onNotify);
    client.once('error', (error: Error) => {
      onLost(error);
      void client.end().catch(() => undefined);
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${client.escapeIdentifier(channel)}`);
    } catch (error) {
      await client.end().catch(() => undefined);
      throw error;
    }
    return () => client.end().catch(() => undefined);
  }

  /**
   * Takes the Postgres advisory lock named `key` for as long as the caller needs it, across
   * transactions, on a pooled connection kept for it; never waits for it. Answers the function
   * that lets it go again, or `undefined` while someone else holds it. A `shared` lock may be held
   * by many at once, but never while anyone holds the same lock not shared.
   */
  async tryLock(key: string, shared = false): Promise<(() => Promise<void>) | undefined> {
    const kind = shared ? '_shared' : '';
    const client = await this.pool.connect();
    try {
      const { rows } = await client.query<{ locked: boolean }>(
        `select pg_try_advisory_lock${kind}(hashtextextended($1, 0)) as locked`,
        [key],
      );
      if (rows[0]?.locked !== true) {
        client.release();
        return undefined;
      }
    } catch (error) {
      client.release(true);
      throw error;
    }
    return async () => {
      try {
        await client.query(`select pg_advisory_unlock${kind}(hashtextextended($1, 0))`, [key]);
        client.release();
      } catch (error) {
        // A connection that couldn't let go is closed, which lets go of the lock too.
        client.release(error instanceof Error ? error : true);
      }
    };
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
