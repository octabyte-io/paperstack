// `ctx.db` inside a plugin's own process (ADR 0083): a Drizzle handle on the plugin's plain login,
// kept to one organization's rows by `@paperstack/plugin-data`. Loaded by the plugin runner only for
// a plugin that keeps data, so a process that keeps none stays as small as it was. Plain
// JavaScript, like the runner.
import { organizationDatabase } from '@paperstack/plugin-data/organization-database';
import pg from 'pg';

/** @typedef {{ connectionString: string, schema: string }} DatabaseLogin */

/** The plugin process's one pool, made on first use. @type {pg.Pool | undefined} */
let pool;

/**
 * `ctx.db` for work in `organizationId`, on the plugin process's one pool on `login`, the plugin's
 * plain login (ADR 0084), made on first use: at most 2 connections, each closed after 10 seconds
 * idle, with names without a schema meaning the plugin's own. Where no organization is known it
 * throws at any use, saying why.
 * @param {DatabaseLogin} login
 * @param {string | undefined} organizationId
 * @returns {import('drizzle-orm/node-postgres').NodePgDatabase}
 */
export function databaseFor(login, organizationId) {
  const connect = () => {
    pool ??= new pg.Pool({
      connectionString: login.connectionString,
      max: 2,
      idleTimeoutMillis: 10_000,
      options: `-c search_path=${login.schema}`,
    });
    return pool.connect();
  };
  return organizationDatabase({ connect }, organizationId);
}
