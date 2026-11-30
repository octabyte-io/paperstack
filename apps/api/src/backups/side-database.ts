import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';

// The side database a restore builds beside the install's own and swaps in by name at the end
// (ADR 0147). Creating, renaming and dropping databases needs the database login to be a
// superuser, as Compose's is; it works from the server's `postgres` database.

/** The name of the database `databaseUrl` names. */
const nameOf = (databaseUrl: string) => decodeURIComponent(new URL(databaseUrl).pathname.slice(1));

/** `databaseUrl` naming the database `name` on the same server. */
function urlOf(databaseUrl: string, name: string): string {
  const url = new URL(databaseUrl);
  url.pathname = `/${encodeURIComponent(name)}`;
  return url.toString();
}

/** The name of the side database a restore builds for the database `name`. */
const sideNameOf = (name: string) => `${name}_restoring`;

/** The name the install's old database has between the swap and its drop. */
const replacedNameOf = (name: string) => `${name}_replaced`;

/** How many times renaming the old database is tried while its last connections close. */
const renameTries = 10;

/** Runs `work` on a connection to the server's `postgres` database, beside `databaseUrl`. */
async function onServer<T>(databaseUrl: string, work: (server: pg.Client) => Promise<T>) {
  const server = new pg.Client({ connectionString: urlOf(databaseUrl, 'postgres') });
  await server.connect();
  try {
    return await work(server);
  } finally {
    await server.end();
  }
}

/**
 * Makes the side database for the install's database `databaseUrl` afresh, empty, dropping one an
 * earlier restore left behind; answers its address.
 */
export async function makeSideDatabase(databaseUrl: string): Promise<string> {
  const side = sideNameOf(nameOf(databaseUrl));
  await onServer(databaseUrl, async (server) => {
    const name = server.escapeIdentifier(side);
    await server.query(`drop database if exists ${name} with (force)`);
    await server.query(`create database ${name} template template0`);
  });
  return urlOf(databaseUrl, side);
}

/** Drops the side database of the install's database `databaseUrl`, if there is one. */
export async function dropSideDatabase(databaseUrl: string): Promise<void> {
  await onServer(databaseUrl, async (server) => {
    const name = server.escapeIdentifier(sideNameOf(nameOf(databaseUrl)));
    await server.query(`drop database if exists ${name} with (force)`);
  });
}

/**
 * Swaps the side database in for the install's database `databaseUrl` by name: no new connection
 * is let into the old one, `beforeCutOff` runs (the restore lets its own connections go), every
 * other connection is cut off, the old one is renamed out of the way and the side database takes
 * its name; then the old one is dropped. When the side database can't take the name, the old one
 * is put back as it was and the failure thrown.
 */
export async function swapInSideDatabase(
  databaseUrl: string,
  beforeCutOff: () => Promise<void>,
): Promise<void> {
  const real = nameOf(databaseUrl);
  await onServer(databaseUrl, async (server) => {
    const realName = server.escapeIdentifier(real);
    const sideName = server.escapeIdentifier(sideNameOf(real));
    const replacedName = server.escapeIdentifier(replacedNameOf(real));
    await server.query(`drop database if exists ${replacedName} with (force)`);
    await server.query(`alter database ${realName} with allow_connections false`);
    try {
      await beforeCutOff();
      await renameCuttingOff(server, real, replacedName);
    } catch (error) {
      await server.query(`alter database ${realName} with allow_connections true`);
      throw error;
    }
    try {
      await server.query(`alter database ${sideName} rename to ${realName}`);
    } catch (error) {
      await server.query(`alter database ${replacedName} rename to ${realName}`);
      await server.query(`alter database ${realName} with allow_connections true`);
      throw error;
    }
    // Left behind if it fails, it is dropped by the next restore's swap.
    await server.query(`drop database ${replacedName} with (force)`).catch(() => undefined);
  });
}

/** Renames the database `real` to `to`, cutting off its connections until none is left. */
async function renameCuttingOff(server: pg.Client, real: string, to: string): Promise<void> {
  for (let tried = 1; ; tried += 1) {
    await server.query(
      'select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()',
      [real],
    );
    try {
      await server.query(`alter database ${server.escapeIdentifier(real)} rename to ${to}`);
      return;
    } catch (error) {
      if (tried === renameTries) throw error;
      await sleep(200);
    }
  }
}
