import { once } from 'node:events';
import { createServer } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { issuesPage } from '../issues-page.js';
import { runApi } from '../run-api.js';
import { migrateUpTo } from '../testing/migrations.js';
import {
  queryTestDatabase,
  startEmptyTestDatabase,
  type TestDatabase,
} from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { paperstackVersion } from '../version.js';

// What an admin reads when the api's upgrade of the database fails, and that it exits 1 so
// Compose's restart tries again. The running PaperStack is `paperstackVersion`.

const own = paperstackVersion;

/** What an upgrade changes: the migrations run and the tables there are. */
const upgradesOf = async (databaseUrl: string) => ({
  migrations: await queryTestDatabase(
    databaseUrl,
    'select hash, created_at from drizzle.__drizzle_migrations order by id',
  ),
  tables: await queryTestDatabase(
    databaseUrl,
    `select table_name from information_schema.tables where table_schema = 'public' order by 1`,
  ),
});

describe('a start whose upgrade fails', () => {
  const databases: TestDatabase[] = [];
  const apis: INestApplication[] = [];

  const emptyDatabase = async () => {
    const database = await startEmptyTestDatabase();
    databases.push(database);
    return database.getConnectionUri();
  };

  /** Runs the api as its container does, answering what it printed and the exit code, if any. */
  const run = async (databaseUrl: string) => {
    const printed: string[] = [];
    let exitCode: number | undefined;
    const api = await runApi(testApiEnv(databaseUrl), {
      print: (message) => printed.push(String(message)),
      exit: (code) => (exitCode = code),
    });
    if (api !== undefined) apis.push(api);
    return { lines: printed.join('\n').split('\n'), exitCode };
  };

  afterAll(async () => {
    await Promise.all(apis.map((api) => api.close()));
    await Promise.all(databases.map((database) => database.stop()));
  });

  it('says a failed core upgrade changed nothing, which step failed and what to do, and exits 1', async () => {
    const url = await emptyDatabase();
    await migrateUpTo(url, '0067_event_request_id');
    // A table where the next migration makes one makes that migration fail.
    await queryTestDatabase(url, 'create table paperstack_versions (version text)');
    const before = await upgradesOf(url);

    const ran = await run(url);

    expect(ran).toEqual({
      lines: [
        `PaperStack ${own} could not upgrade the database. Nothing was changed: it is still as your previous PaperStack left it.`,
        'Step that failed: 0068_paperstack_versions. The database said: relation "paperstack_versions" already exists.',
        `What to do: start your previous PaperStack images again (docker compose up -d with the old version), then report this, with these lines, on PaperStack's GitHub Issues (${issuesPage}).`,
        'Details: CREATE TABLE "paperstack_versions" ( "version" text PRIMARY KEY NOT NULL, "last_started_at" timestamp with time zone DEFAULT now() NOT NULL );',
      ],
      exitCode: 1,
    });
    expect(await upgradesOf(url)).toEqual(before);
  });

  it('names the PaperStack version that left the database as it is', async () => {
    const url = await emptyDatabase();
    await migrateUpTo(url, '0070_export_told');
    await queryTestDatabase(
      url,
      `insert into paperstack_versions (version) values ('0.11.0'), ('0.12.0'), ('0.9.0')`,
    );
    await queryTestDatabase(url, 'create table unfinished_upgrades (version text)');
    const before = await upgradesOf(url);

    const ran = await run(url);

    expect(ran.lines.slice(0, 2)).toEqual([
      `PaperStack ${own} could not upgrade the database. Nothing was changed: it is still as PaperStack 0.12.0 left it.`,
      'Step that failed: 0071_unfinished_upgrades. The database said: relation "unfinished_upgrades" already exists.',
    ]);
    expect(ran.exitCode).toBe(1);
    expect(await upgradesOf(url)).toEqual(before);
  });

  it('says it can’t reach the database, naming its address, and exits 1', async () => {
    const port = String(await closedPort());

    const ran = await run(`postgres://paperstack:secret@127.0.0.1:${port}/paperstack`);

    expect(ran).toEqual({
      lines: [
        `PaperStack can't reach its database (127.0.0.1:${port}) after 10 tries: connect ECONNREFUSED 127.0.0.1:${port}. Check that the postgres container is running: docker compose ps`,
      ],
      exitCode: 1,
    });
  }, 30_000);

  it('says plainly that the connection dropped during the upgrade, and exits 1', async () => {
    const url = await emptyDatabase();
    await migrateUpTo(url, '0014_organization_logo');
    const before = await upgradesOf(url);
    // Holding the upgrade lock keeps the api waiting for it, mid-upgrade, until its connection is
    // killed.
    const holder = new pg.Client({ connectionString: url });
    await holder.connect();
    await holder.query('select pg_advisory_lock(7412001)');

    const running = run(url);
    await expect
      .poll(
        async () =>
          (
            await holder.query(
              `select pg_terminate_backend(pid) from pg_stat_activity
               where datname = current_database() and pid <> pg_backend_pid() and wait_event_type = 'Lock'`,
            )
          ).rowCount,
        { timeout: 10_000, interval: 50 },
      )
      .toBe(1);
    const ran = await running;
    await holder.end();

    expect(ran).toEqual({
      lines: [
        `PaperStack ${own} lost its connection to the database during the upgrade. Nothing was changed. Start PaperStack again once the database is back (docker compose up -d).`,
      ],
      exitCode: 1,
    });
    expect(await upgradesOf(url)).toEqual(before);
  });

  it('says a failure after the upgrade needs this version started again, and asks to report a second one in a row', async () => {
    const url = await emptyDatabase();
    await migrateUpTo(url, '0014_organization_logo');
    await queryTestDatabase(url, `insert into organizations (name, slug) values ('Acme', null)`);
    // Filling in the missing short name fails while this trigger is there.
    await queryTestDatabase(
      url,
      `create function no_short_names() returns trigger language plpgsql as
         $$ begin raise exception 'short names are switched off'; end $$`,
    );
    const switchOffShortNames = () =>
      queryTestDatabase(
        url,
        `create trigger no_short_names before update on organizations
           for each row execute function no_short_names()`,
      );
    await switchOffShortNames();
    const firstLines = [
      `PaperStack ${own} upgraded the database, but could not finish one last step (filling in missing short names): short names are switched off.`,
      `Start PaperStack ${own} again to finish it. Don't go back to older images: the database is already upgraded.`,
    ];

    const first = await run(url);
    const second = await run(url);

    expect(first).toEqual({ lines: firstLines, exitCode: 1 });
    expect(second).toEqual({
      lines: [
        ...firstLines,
        `It failed the same way at the start before, so please report this, with these lines, on PaperStack's GitHub Issues (${issuesPage}).`,
      ],
      exitCode: 1,
    });
    expect(await queryTestDatabase(url, 'select * from paperstack_versions')).toEqual([]);

    // Once a start finishes, the next failure is a first one again.
    await queryTestDatabase(url, 'drop trigger no_short_names on organizations');
    expect((await run(url)).exitCode).toBeUndefined();
    await queryTestDatabase(url, `insert into organizations (name, slug) values ('Beta', null)`);
    await switchOffShortNames();
    expect(await run(url)).toEqual({ lines: firstLines, exitCode: 1 });
  });
});

/** A local port nothing listens on. */
async function closedPort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  server.close();
  await once(server, 'close');
  if (address === null || typeof address === 'string') throw new Error('No port');
  return address.port;
}
