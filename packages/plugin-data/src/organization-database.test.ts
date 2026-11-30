import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { type Connections, organizationDatabase } from './organization-database.js';

// `ctx.db` is kept to the organization whose work is being handled (ADR 0071): each plain query
// runs in a short transaction that sets the organization first, and a transaction sets it once,
// at its start. Here the connections are a stand-in that writes down what each one is sent.

const organizationId = '0190a0de-0000-7000-8000-000000000001';

/** Connections that answer every query with no rows, writing down each one's statements. */
function recordedConnections(fail?: (text: string) => boolean) {
  const sent: string[][] = [];
  const released: unknown[] = [];
  const connections: Connections = {
    connect() {
      const statements: string[] = [];
      sent.push(statements);
      const client = {
        query(config: string | pg.QueryConfig, values?: unknown[]) {
          const text = typeof config === 'string' ? config : config.text;
          const given = values ?? (typeof config === 'string' ? undefined : config.values);
          statements.push(given?.length ? `${text} ${JSON.stringify(given)}` : text);
          if (fail?.(text)) return Promise.reject(new Error(`refused: ${text}`));
          return Promise.resolve({ rows: [], fields: [], rowCount: 0, command: '', oid: 0 });
        },
        release(broken?: unknown) {
          released.push(broken);
        },
      };
      return Promise.resolve(client as unknown as pg.PoolClient);
    },
  };
  return { connections, sent, released };
}

describe('ctx.db in an organization', () => {
  it('runs each plain query in a short transaction of its own that sets the organization first', async () => {
    const { connections, sent, released } = recordedConnections();
    const db = organizationDatabase(connections, organizationId);

    await db.execute(sql`select 1`);
    await db.execute(sql`select 2`);

    expect(sent).toEqual([
      [
        'BEGIN',
        `SELECT set_config($1, $2, true) ["paperstack.organization_id","${organizationId}"]`,
        'select 1',
        'COMMIT',
      ],
      [
        'BEGIN',
        `SELECT set_config($1, $2, true) ["paperstack.organization_id","${organizationId}"]`,
        'select 2',
        'COMMIT',
      ],
    ]);
    expect(released).toEqual([undefined, undefined]);
  });

  it('sets the organization once, at the start of a transaction, on a connection of its own', async () => {
    const { connections, sent } = recordedConnections();
    const db = organizationDatabase(connections, organizationId);

    await db.transaction(async (tx) => {
      await tx.execute(sql`select 1`);
      await tx.execute(sql`select 2`);
    });

    expect(sent).toEqual([
      [
        'begin',
        `SELECT set_config($1, $2, true) ["paperstack.organization_id","${organizationId}"]`,
        'select 1',
        'select 2',
        'commit',
      ],
    ]);
  });

  it('rolls a failed plain query back and gives its connection back', async () => {
    const { connections, sent, released } = recordedConnections((text) => text === 'select 1');
    const db = organizationDatabase(connections, organizationId);

    await expect(db.execute(sql`select 1`)).rejects.toThrow();

    expect(sent[0]?.at(-1)).toBe('ROLLBACK');
    expect(released).toEqual([undefined]);
  });

  it('throws a connection away that can’t even roll back', async () => {
    const { connections, released } = recordedConnections(
      (text) => text === 'select 1' || text === 'ROLLBACK',
    );
    const db = organizationDatabase(connections, organizationId);

    await expect(db.execute(sql`select 1`)).rejects.toThrow();

    expect(released).toEqual([new Error('refused: ROLLBACK')]);
  });
});

describe('ctx.db where no organization is known', () => {
  it('throws at any use, saying why, without reaching the database', async () => {
    const { connections, sent } = recordedConnections();
    const db = organizationDatabase(connections, undefined);

    // Handing it on, as an async function returning it does, is no use.
    await expect(Promise.resolve(db)).resolves.toBe(db);
    expect(() => db.select({ one: sql`1` })).toThrow(
      'ctx.db can’t be used here: no organization is known. Use it in a hook, an event handler or a job.',
    );
    expect(() => db.execute(sql`select 1`)).toThrow('no organization is known');
    expect(sent).toEqual([]);
  });
});
