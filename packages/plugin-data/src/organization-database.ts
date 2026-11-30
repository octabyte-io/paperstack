// `ctx.db` (ADR 0083): a Drizzle node-postgres handle on the plugin's plain login, kept to one
// organization's rows (ADR 0071). The api's plugin runner puts it on a node-postgres pool; the
// connections it takes can be anything that hands out pool clients, so the SDK's test environment
// can put it on PGlite (ADR 0099). Its own entry, so a process that keeps no data never loads it.
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { organizationSetting } from './organization-setting.js';

/** Where `ctx.db` borrows its connections: a node-postgres pool, or anything that acts as one. */
export interface Connections {
  /** Only the promise form, the one Drizzle uses. */
  connect(): Promise<pg.PoolClient>;
}

/**
 * The connections as one organization's `ctx.db` sees them: each plain query runs in a short
 * transaction of its own that first sets the organization, and a transaction Drizzle starts
 * borrows a connection of its own (set once, at its start, by {@link organizationDatabase}).
 * A `pg.Pool`, so Drizzle borrows a connection for each transaction; ending it leaves the shared
 * connections open.
 */
class OrganizationPool extends pg.Pool {
  readonly #shared: Connections;
  readonly #organizationId: string;

  constructor(shared: Connections, organizationId: string) {
    super();
    this.#shared = shared;
    this.#organizationId = organizationId;
  }

  /** Only the promise form, the one Drizzle uses. */
  override connect(): Promise<pg.PoolClient> {
    return this.#shared.connect();
  }

  // @ts-expect-error -- only the promise form, the one Drizzle uses.
  override async query(config: pg.QueryConfig, values?: unknown[]): Promise<pg.QueryResult> {
    const client = await this.#shared.connect();
    let broken: Error | undefined;
    // A connection that can't even roll back is thrown away, not given back.
    try {
      await client.query('BEGIN');
      await client.query('SELECT set_config($1, $2, true)', [
        organizationSetting,
        this.#organizationId,
      ]);
      const result = await client.query(config, values);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch((failed: unknown) => {
        broken = failed instanceof Error ? failed : new Error(String(failed));
      });
      throw error;
    } finally {
      client.release(broken);
    }
  }

  override end(): Promise<void> {
    return Promise.resolve();
  }
}

/**
 * `ctx.db` for work in `organizationId`, on `connections` (whose connections already have the
 * plugin's schema as their search path). Where no organization is known it throws at any use,
 * saying why.
 */
export function organizationDatabase(
  connections: Connections,
  organizationId: string | undefined,
): NodePgDatabase {
  if (!organizationId) {
    return new Proxy(
      {},
      {
        // Not a promise, so handing it on through `await` doesn't count as using it.
        get(_, key) {
          if (key === 'then') return undefined;
          throw new Error(
            'ctx.db can’t be used here: no organization is known. Use it in a hook, an event handler or a job.',
          );
        },
      },
    ) as NodePgDatabase;
  }
  // Its `query` takes only the form Drizzle sends, so it is a pool to Drizzle but not to TypeScript.
  const pool = new OrganizationPool(connections, organizationId) as unknown as pg.Pool;
  const db = drizzle({ client: pool });
  const transaction = db.transaction.bind(db);
  const inOrganization: typeof db.transaction = (work, config) =>
    transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config(${organizationSetting}, ${organizationId}, true)`);
      return work(tx);
    }, config);
  db.transaction = inOrganization;
  return db;
}
