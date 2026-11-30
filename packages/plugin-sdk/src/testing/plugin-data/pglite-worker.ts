// The thread PGlite runs in. PGlite keeps a timer of its own going while a database is open, so
// on the test's own thread a forgotten `ps.close()` would keep the test process alive; on a
// thread of its own, which the host lets go of whenever nothing waits on it, it never does.

/** What the test's thread asks of the PGlite thread. */
export type PGliteRequest =
  /** Opens a database: an empty one, or a copy of a saved one. Answers its number. */
  | { readonly op: 'open'; readonly copyOf?: number }
  /**
   * Runs SQL text on database `db`, every value given and answered as PostgreSQL's text: with
   * values one statement, without them any number (answering a list when more than one).
   */
  | {
      readonly op: 'query';
      readonly db: number;
      readonly text: string;
      readonly values?: readonly (string | null)[];
      readonly rowMode?: 'array';
    }
  /** Saves database `db` as it stands, to open copies of. Answers the saved copy's number. */
  | { readonly op: 'save'; readonly db: number }
  /** Rolls back the transaction a connection to database `db` left open, if it did. */
  | { readonly op: 'release'; readonly db: number }
  | { readonly op: 'close'; readonly db: number };

/** One statement's answer, every value as PostgreSQL's text. */
export interface PGliteResult {
  readonly rows: readonly ((string | null)[] | Record<string, string | null>)[];
  readonly fields: readonly { readonly name: string; readonly dataTypeID: number }[];
  readonly affectedRows: number;
}

/** A PostgreSQL error, as plain fields, to be made a node-postgres `DatabaseError` again. */
export type PGliteFailure = Record<string, string | undefined> & { readonly message: string };

/**
 * The PGlite thread's own code, run as given (plain JavaScript, so no build step or test runner
 * changes it), with PGlite's address as its `workerData`: answers each {@link PGliteRequest}
 * message `{ id, request }` with `{ id, value }` or `{ id, failure }`, one at a time, in order.
 */
export const pgliteWorkerCode = String.raw`
(async () => {
  // Whether the thread runs it as a module or not, as the process's own flags say.
  const { parentPort, workerData } = await import('node:worker_threads');
  const pglite = await import(workerData);
  // Every value stays PostgreSQL's text, both ways, as node-postgres reads and sends them.
  const asIs = (keys) => Object.fromEntries(keys.map((key) => [key, (text) => text]));
  const options = {
    parsers: asIs(Object.keys(pglite.types.parsers)),
    serializers: asIs(Object.keys(pglite.types.serializers)),
  };
  const databases = new Map();
  const saved = new Map();
  let last = 0;
  const databaseOf = (db) => {
    const found = databases.get(db);
    if (!found) throw new Error('The test environment’s database ' + db + ' is closed.');
    return found.db;
  };
  const plain = (result) => ({
    rows: result.rows,
    fields: result.fields.map(({ name, dataTypeID }) => ({ name, dataTypeID })),
    affectedRows: result.affectedRows ?? 0,
  });
  const answer = async (request) => {
    switch (request.op) {
      case 'open': {
        const copy = request.copyOf === undefined ? undefined : saved.get(request.copyOf);
        const db = await pglite.PGlite.create({ ...options, loadDataDir: copy });
        // PGlite adds a reader of its own for each array type as it starts: those too stay text.
        databases.set(++last, { db, parsers: asIs(Object.keys(db.parsers)) });
        return last;
      }
      case 'query': {
        const db = databaseOf(request.db);
        const shape = { rowMode: request.rowMode ?? 'object', parsers: databases.get(request.db).parsers };
        if (request.values?.length) return plain(await db.query(request.text, request.values, shape));
        const results = (await db.exec(request.text, shape)).map(plain);
        return results.length === 1 ? results[0] : results;
      }
      case 'save': {
        saved.set(++last, await databaseOf(request.db).dumpDataDir('none'));
        return last;
      }
      case 'release': {
        const db = databaseOf(request.db);
        if (db.isInTransaction()) await db.exec('ROLLBACK');
        return undefined;
      }
      case 'close': {
        await databases.get(request.db)?.db.close();
        databases.delete(request.db);
        return undefined;
      }
    }
  };
  const fieldsOf = (error) =>
    Object.fromEntries(Object.entries(error).filter(([, value]) => typeof value === 'string'));
  let queue = Promise.resolve();
  parentPort.on('message', ({ id, request }) => {
    queue = queue.then(async () => {
      try {
        parentPort.postMessage({ id, value: await answer(request) });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        parentPort.postMessage({ id, failure: { ...fieldsOf(error), message } });
      }
    });
  });
})();
`;
