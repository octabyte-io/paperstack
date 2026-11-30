import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { databaseFor } from './plugin-runner-db.js';

// `ctx.db` is tied to the organization whose work is being handled (ADR 0071); where none is known,
// such as code a plugin runs as its process starts, it is only a clear error.

const login = {
  connectionString: 'postgres://plugin_ledger@127.0.0.1:1/paperstack',
  schema: 'plugin_ledger',
};

describe('ctx.db where no organization is known', () => {
  it('throws at any use, saying why, without reaching the database', async () => {
    const db = databaseFor(login, undefined);

    // Handing it on, as an async function returning it does, is no use.
    await expect(Promise.resolve(db)).resolves.toBe(db);
    expect(() => db.select({ one: sql`1` })).toThrow(
      'ctx.db can’t be used here: no organization is known. Use it in a hook, an event handler or a job.',
    );
    expect(() => db.execute(sql`select 1`)).toThrow('no organization is known');
  });
});
