import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import {
  queryTestDatabase,
  startEmptyTestDatabase,
  startTestDatabase,
  type TestDatabase,
} from './postgres.js';

const tables = (database: TestDatabase) =>
  queryTestDatabase(
    database.getConnectionUri(),
    `select table_name from information_schema.tables where table_schema = 'public' order by 1`,
  );

describe('the test databases', () => {
  const started: TestDatabase[] = [];
  const start = async (make: () => Promise<TestDatabase>) => {
    const database = await make();
    started.push(database);
    return database;
  };

  afterAll(async () => {
    await Promise.all(started.map((database) => database.stop()));
  });

  it('come migrated and holding no rows', async () => {
    const database = await start(startTestDatabase);

    expect(await tables(database)).toContainEqual({ table_name: 'documents' });
    expect(
      await queryTestDatabase(database.getConnectionUri(), 'select count(*)::int as n from users'),
    ).toEqual([{ n: 0 }]);
  });

  it('never see each other’s rows', async () => {
    const [first, second] = await Promise.all([start(startTestDatabase), start(startTestDatabase)]);

    await queryTestDatabase(
      first.getConnectionUri(),
      `insert into users (name, email) values ('Ann', 'ann@example.com')`,
    );

    expect(first.getConnectionUri()).not.toBe(second.getConnectionUri());
    expect(await queryTestDatabase(second.getConnectionUri(), 'select email from users')).toEqual(
      [],
    );
  });

  it('come with no tables at all when asked for an empty one, for migration tests', async () => {
    const database = await start(startEmptyTestDatabase);

    expect(await tables(database)).toEqual([]);
  });

  it('are gone once stopped, even while something is still connected', async () => {
    const database = await startTestDatabase();
    const url = database.getConnectionUri();
    const leftOpen = new pg.Client({ connectionString: url });
    leftOpen.on('error', () => undefined);
    await leftOpen.connect();

    await database.stop();

    await expect(queryTestDatabase(url, 'select 1')).rejects.toThrow(/does not exist/);
  });
});
