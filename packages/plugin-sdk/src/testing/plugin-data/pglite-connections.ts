// node-postgres connections on one PGlite database, so `ctx.db` and `ps.db` are the very Drizzle
// node-postgres handle production gives (ADR 0099). Values go both ways as PostgreSQL's text and
// are read and sent with node-postgres's own rules, so rows come back as they would from a real
// server. PGlite has one connection, so each connection waits for the one before to be given back.
import pg from 'pg';
import pgUtils from 'pg/lib/utils.js';

import { type PGliteHost, PGliteRefusal } from './pglite-host.js';
import type { PGliteResult } from './pglite-worker.js';

/** A query as Drizzle and node-postgres hand it over. */
interface QueryConfig {
  readonly text: string;
  readonly values?: readonly unknown[];
  readonly rowMode?: string;
  readonly types?: { getTypeParser(oid: number, format?: string): TextParser };
}

/** Reads one value from PostgreSQL's text. */
type TextParser = (text: string) => unknown;

/** node-postgres's own reader for type `oid`. */
const pgParserOf = pg.types.getTypeParser as (oid: number, format: 'text') => TextParser;

/** Connections as a node-postgres pool hands them out, which `ctx.db` borrows. */
interface Connections {
  connect(): Promise<pg.PoolClient>;
}

/** The failure switch: while it holds an error, every statement fails with it. */
export interface FailureSwitch {
  error?: Error;
}

/** `value` as the text node-postgres would send for it. */
function textOf(value: unknown): string | null {
  const prepared = pgUtils.prepareValue(value);
  if (prepared === null || prepared === undefined) return null;
  if (Buffer.isBuffer(prepared)) return `\\x${prepared.toString('hex')}`;
  return prepared;
}

/** PostgreSQL's error as node-postgres throws it. */
function databaseError(refusal: PGliteRefusal): pg.DatabaseError {
  const error = new pg.DatabaseError(refusal.message, 0, 'error');
  for (const [key, value] of Object.entries(refusal.fields)) {
    if (key !== 'message' && key !== 'name' && key !== 'stack')
      Object.assign(error, { [key]: value });
  }
  return error;
}

/** One statement's answer read as node-postgres reads it. */
function resultOf(config: QueryConfig, answer: PGliteResult): pg.QueryResult {
  const parse = (oid: number, text: string | null | undefined) => {
    if (text === null || text === undefined) return null;
    const parser = config.types?.getTypeParser(oid, 'text') ?? pgParserOf(oid, 'text');
    return parser(text);
  };
  const fields = answer.fields.map(({ name, dataTypeID }) => ({
    name,
    dataTypeID,
    tableID: 0,
    columnID: 0,
    dataTypeSize: -1,
    dataTypeModifier: -1,
    format: 'text' as const,
  }));
  // Made here with `Array.from`, never by mapping the worker's arrays: under Jest, which runs
  // tests in a vm context, those belong to another realm, and so would the rows the test reads.
  const rows = Array.from(answer.rows, (row) =>
    config.rowMode === 'array'
      ? Array.from(row as (string | null)[], (text, at) => parse(fields[at]?.dataTypeID ?? 0, text))
      : Object.fromEntries(
          fields.map(({ name, dataTypeID }) => [
            name,
            parse(dataTypeID, (row as Record<string, string | null>)[name]),
          ]),
        ),
  );
  const command = /^\s*(\w+)/u.exec(config.text)?.[1]?.toUpperCase() ?? '';
  const rowCount = answer.affectedRows > 0 ? answer.affectedRows : rows.length;
  return { command, rowCount, oid: 0, rows, fields };
}

/**
 * Sends `config` to database `db`, as node-postgres's `query` does: one result, or a list of them
 * for several statements sent without values.
 */
async function queryOn(
  host: PGliteHost,
  db: number,
  config: QueryConfig,
): Promise<pg.QueryResult | pg.QueryResult[]> {
  try {
    const answer = await host.ask({
      op: 'query',
      db,
      text: config.text,
      ...(config.values?.length ? { values: config.values.map(textOf) } : {}),
      ...(config.rowMode === 'array' ? { rowMode: 'array' as const } : {}),
    });
    return Array.isArray(answer)
      ? answer.map((each) => resultOf(config, each))
      : resultOf(config, answer);
  } catch (error) {
    throw error instanceof PGliteRefusal ? databaseError(error) : error;
  }
}

/** Runs one SQL statement on database `db` and answers its rows: for PaperStack's own setup. */
export function sqlOn(host: PGliteHost, db: number) {
  return {
    async query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
      const result = await queryOn(host, db, { text, ...(values ? { values } : {}) });
      return Array.isArray(result) ? { rows: [] } : (result as { rows: Record<string, unknown>[] });
    },
  };
}

/**
 * The connections to database `db`, one at a time however many sets of them are made: each set
 * made with a failure switch fails every connection and statement with its error while it holds
 * one, and a connection given back in the middle of a transaction has it rolled back.
 */
export function connectionsOn(
  host: PGliteHost,
  db: number,
): (failure?: FailureSwitch) => Connections {
  let free = Promise.resolve();
  return (failure = {}) => ({
    async connect() {
      // A connection can't even be had while the switch holds an error, as when the database is
      // out of reach, so a failed `BEGIN` (which Drizzle doesn't give back) never holds the line.
      if (failure.error) throw failure.error;
      const before = free;
      let giveBack = () => {};
      free = new Promise((done) => {
        giveBack = done;
      });
      await before;
      const client = {
        query(config: string | QueryConfig, values?: readonly unknown[]) {
          if (failure.error) return Promise.reject(failure.error);
          const given = typeof config === 'string' ? { text: config } : config;
          return queryOn(host, db, values ? { ...given, values } : given);
        },
        release() {
          void host
            .ask({ op: 'release', db })
            .catch(() => undefined)
            .finally(giveBack);
        },
      };
      return client as unknown as pg.PoolClient;
    },
  });
}
