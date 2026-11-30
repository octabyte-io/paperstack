import type { INestApplication } from '@nestjs/common';
import { afterAll, describe, expect, it } from 'vitest';
import journal from '../../drizzle/meta/_journal.json' with { type: 'json' };
import { startApi } from '../start-api.js';
import { migrateUpTo } from '../testing/migrations.js';
import {
  queryTestDatabase,
  startEmptyTestDatabase,
  type TestDatabase,
} from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { paperstackVersion } from '../version.js';

// ADR 0139: each database remembers which PaperStack versions started on it, and the api refuses
// a database a newer PaperStack changed. The running PaperStack is `paperstackVersion`; the tests
// stand in for others by writing their rows and migrations by hand.

const versionRows = (databaseUrl: string) =>
  queryTestDatabase(
    databaseUrl,
    'select version, last_started_at from paperstack_versions order by version',
  );

const appliedMigrations = (databaseUrl: string) =>
  queryTestDatabase(databaseUrl, 'select hash, created_at from drizzle.__drizzle_migrations');

/** What a newer PaperStack leaves: one more core migration, made after every one shipped here. */
const addNewerMigration = (databaseUrl: string) =>
  queryTestDatabase(
    databaseUrl,
    `insert into drizzle.__drizzle_migrations (hash, created_at) values ('from-a-newer-paperstack', $1)`,
    [Math.max(...journal.entries.map(({ when }) => when)) + 60_000],
  );

const addVersionRow = (databaseUrl: string, version: string) =>
  queryTestDatabase(
    databaseUrl,
    `insert into paperstack_versions (version, last_started_at) values ($1, '2026-01-02T03:04:05Z')`,
    [version],
  );

describe('the PaperStack versions a database remembers', () => {
  const databases: TestDatabase[] = [];
  const apis: INestApplication[] = [];

  const emptyDatabase = async () => {
    const database = await startEmptyTestDatabase();
    databases.push(database);
    return database.getConnectionUri();
  };

  const start = async (
    databaseUrl: string,
    options: { oldestUpgradedFrom?: string; clock?: TestClock } = {},
  ) => {
    const api = await startApi(testApiEnv(databaseUrl), options);
    apis.push(api);
    return api;
  };

  /** A database the running PaperStack already started on, with its api stopped again. */
  const startedDatabase = async () => {
    const url = await emptyDatabase();
    await (await startApi(testApiEnv(url))).close();
    return url;
  };

  afterAll(async () => {
    await Promise.all(apis.map((api) => api.close()));
    await Promise.all(databases.map((database) => database.stop()));
  });

  it('gives an empty database its first row when the api starts', async () => {
    const url = await emptyDatabase();
    const before = Date.now();

    await start(url);

    const rows = await versionRows(url);
    expect(rows).toEqual([
      { version: paperstackVersion, last_started_at: expect.any(Date) as unknown },
    ]);
    expect((rows[0]?.last_started_at as Date).getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it('records the start at the api clock’s time', async () => {
    const url = await emptyDatabase();
    const clock = new TestClock();
    clock.set(new Date('2031-05-06T07:08:09Z'));

    await start(url, { clock });

    expect(await versionRows(url)).toEqual([
      { version: paperstackVersion, last_started_at: new Date('2031-05-06T07:08:09Z') },
    ]);
  });

  it('moves the last-started time of its row at the next start, keeping one row', async () => {
    const url = await startedDatabase();
    await queryTestDatabase(
      url,
      `update paperstack_versions set last_started_at = '2026-01-02T03:04:05Z'`,
    );

    await start(url);

    const rows = await versionRows(url);
    expect(rows).toHaveLength(1);
    expect((rows[0]?.last_started_at as Date).getTime()).toBeGreaterThan(
      Date.parse('2026-01-02T03:04:05Z'),
    );
  });

  it('upgrades a database some v0.x left, with migrations but no version rows, and gives it its first row', async () => {
    const url = await emptyDatabase();
    await migrateUpTo(url, '0014_organization_logo');

    const api = await start(url);

    expect((await fetch(`${await api.getUrl()}/api/ready`)).status).toBe(200);
    expect(await appliedMigrations(url)).toHaveLength(journal.entries.length);
    expect(await versionRows(url)).toEqual([
      { version: paperstackVersion, last_started_at: expect.any(Date) as unknown },
    ]);
  });

  it('refuses a database a newer PaperStack upgraded, naming it, and writes nothing', async () => {
    const url = await startedDatabase();
    await addNewerMigration(url);
    await addVersionRow(url, '1.2.0');
    const before = await versionRows(url);

    await expect(start(url)).rejects.toMatchObject({
      message:
        `This database was upgraded by a newer PaperStack (1.2.0), so PaperStack ${paperstackVersion} can't run on it.\n` +
        'Start PaperStack 1.2.0 or newer again. To really go back, restore the backup you took before upgrading.',
    });
    expect(await versionRows(url)).toEqual(before);
  });

  it('refuses a database a newer PaperStack upgraded but never recorded, without naming it', async () => {
    const url = await emptyDatabase();
    await migrateUpTo(url, '0014_organization_logo');
    await addNewerMigration(url);

    await expect(start(url)).rejects.toMatchObject({
      message:
        `This database was upgraded by a newer PaperStack, so PaperStack ${paperstackVersion} can't run on it.\n` +
        'Start that newer PaperStack again. To really go back, restore the backup you took before upgrading.',
    });
    // Nothing changed: no newer migration of this PaperStack ran, and no version table appeared.
    expect(await appliedMigrations(url)).toHaveLength(
      journal.entries.findIndex(({ tag }) => tag === '0014_organization_logo') + 2,
    );
    expect(
      await queryTestDatabase(url, `select to_regclass('paperstack_versions')::text as found`),
    ).toEqual([{ found: null }]);
  });

  it('starts an older PaperStack again when no migration happened since, adding its row', async () => {
    const url = await startedDatabase();
    await queryTestDatabase(url, 'delete from paperstack_versions');
    await addVersionRow(url, '1.2.0');

    const api = await start(url);

    expect((await fetch(`${await api.getUrl()}/api/ready`)).status).toBe(200);
    expect(await versionRows(url)).toEqual([
      { version: paperstackVersion, last_started_at: expect.any(Date) as unknown },
      { version: '1.2.0', last_started_at: new Date('2026-01-02T03:04:05Z') },
    ]);
  });

  it('refuses a database older than the oldest PaperStack version it upgrades from, changing nothing', async () => {
    const url = await emptyDatabase();
    await migrateUpTo(url, '0014_organization_logo');
    const before = await appliedMigrations(url);

    await expect(start(url, { oldestUpgradedFrom: '1.0.0' })).rejects.toThrow(
      `This database was last run by a PaperStack older than 1.0.0, but PaperStack ${paperstackVersion} only upgrades from PaperStack 1.0.0 or newer.`,
    );
    expect(await appliedMigrations(url)).toEqual(before);
  });

  it('upgrades a database whose newest version is the oldest one it upgrades from', async () => {
    const url = await startedDatabase();
    await queryTestDatabase(url, 'delete from paperstack_versions');
    await addVersionRow(url, '0.1.0');

    await start(url, { oldestUpgradedFrom: '0.1.0' });

    expect(await versionRows(url)).toEqual([
      { version: '0.1.0', last_started_at: expect.any(Date) as unknown },
      { version: paperstackVersion, last_started_at: expect.any(Date) as unknown },
    ]);
  });

  it('starts an empty database whatever the oldest version it upgrades from', async () => {
    const url = await emptyDatabase();

    await start(url, { oldestUpgradedFrom: '1.0.0' });

    expect(await versionRows(url)).toEqual([
      { version: paperstackVersion, last_started_at: expect.any(Date) as unknown },
    ]);
  });

  it('writes no row when the upgrade fails', async () => {
    const url = await emptyDatabase();
    await migrateUpTo(url, '0014_organization_logo');
    // A table where a later migration makes one makes that migration fail.
    await queryTestDatabase(url, 'create table paperstack_versions (version text)');

    await expect(start(url)).rejects.toThrow(
      /could not upgrade the database\. Nothing was changed/,
    );
    expect(await queryTestDatabase(url, 'select * from paperstack_versions')).toEqual([]);
  });
});
