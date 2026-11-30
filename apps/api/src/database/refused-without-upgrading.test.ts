import { afterAll, describe, expect, it } from 'vitest';
import journal from '../../drizzle/meta/_journal.json' with { type: 'json' };
import { runCommand as paperstack } from '../testing/fake-terminal.js';
import { migrateUpTo } from '../testing/migrations.js';
import {
  queryTestDatabase,
  startEmptyTestDatabase,
  startTestDatabase,
  type TestDatabase,
} from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { startTestWorker } from '../testing/test-worker.js';
import { testStorageFolder } from '../testing/storage-folders.js';
import { paperstackVersion } from '../version.js';
import { runWorker } from '../worker/run-worker.js';

// ADR 0139: the worker and the commands that open the database directly never upgrade it. They
// read the same state the api checks and refuse a database a newer PaperStack changed, or one not
// yet upgraded to their own version, changing nothing. The running PaperStack is
// `paperstackVersion`; the tests stand in for others by writing their rows and migrations by hand.

/** What a newer PaperStack leaves: one more core migration, made after every one shipped here. */
const addNewerMigration = (databaseUrl: string) =>
  queryTestDatabase(
    databaseUrl,
    `insert into drizzle.__drizzle_migrations (hash, created_at) values ('from-a-newer-paperstack', $1)`,
    [Math.max(...journal.entries.map(({ when }) => when)) + 60_000],
  );

/** Everything the refusals could change: the migrations run and the version rows. */
const picture = async (databaseUrl: string) => ({
  migrations: await queryTestDatabase(
    databaseUrl,
    'select hash, created_at from drizzle.__drizzle_migrations order by created_at, hash',
  ),
  versions: (
    await queryTestDatabase(databaseUrl, `select to_regclass('paperstack_versions')::text as found`)
  )[0]?.found
    ? await queryTestDatabase(
        databaseUrl,
        'select version, last_started_at from paperstack_versions order by version',
      )
    : null,
});

const newerLines = (prefix: string) => [
  `${prefix} This database was upgraded by a newer PaperStack (1.2.0), so PaperStack ${paperstackVersion} can't run on it.`,
  'Start PaperStack 1.2.0 or newer again. To really go back, restore the backup you took before upgrading.',
];

const unnamedNewerLines = (prefix: string) => [
  `${prefix} This database was upgraded by a newer PaperStack, so PaperStack ${paperstackVersion} can't run on it.`,
  'Start that newer PaperStack again. To really go back, restore the backup you took before upgrading.',
];

const notUpgradedLine = (prefix: string) =>
  `${prefix} The database isn't upgraded to PaperStack ${paperstackVersion} yet. Start the api first: it does the upgrade (docker compose up -d).`;

describe('the worker and the direct-database commands on a database they don’t understand', () => {
  const databases: TestDatabase[] = [];

  afterAll(async () => {
    await Promise.all(databases.map((database) => database.stop()));
  });

  /** A database the running PaperStack is up to date on. */
  const upToDate = async () => {
    const database = await startTestDatabase();
    databases.push(database);
    return database.getConnectionUri();
  };

  /** A database a newer PaperStack upgraded, with its version row when `version` is given. */
  const newer = async (version?: string) => {
    const url = await upToDate();
    await addNewerMigration(url);
    if (version !== undefined) {
      await queryTestDatabase(
        url,
        `insert into paperstack_versions (version, last_started_at) values ($1, '2026-01-02T03:04:05Z')`,
        [version],
      );
    }
    return url;
  };

  /** A database some v0.x left, not yet upgraded to this version. */
  const older = async () => {
    const database = await startEmptyTestDatabase();
    databases.push(database);
    const url = database.getConnectionUri();
    await migrateUpTo(url, '0014_organization_logo');
    return url;
  };

  /** Runs the worker as its container does, answering what it printed and its exit code. */
  const worker = async (databaseUrl: string) => {
    const printed: unknown[] = [];
    const exits: number[] = [];
    const running = await runWorker(testApiEnv(databaseUrl), {
      healthPort: 0,
      print: (message) => printed.push(message),
      exit: (code) => exits.push(code),
    });
    await running?.close();
    return { printed, exits, started: running !== undefined };
  };

  describe('the worker', () => {
    it('refuses a database a newer PaperStack upgraded, naming it, exits 1 and changes nothing', async () => {
      const url = await newer('1.2.0');
      const before = await picture(url);

      expect(await worker(url)).toEqual({
        printed: [newerLines('The worker:').join('\n')],
        exits: [1],
        started: false,
      });
      expect(await picture(url)).toEqual(before);
    });

    it('refuses a database a newer PaperStack upgraded but never recorded, without naming it', async () => {
      const url = await newer();
      const before = await picture(url);

      expect(await worker(url)).toEqual({
        printed: [unnamedNewerLines('The worker:').join('\n')],
        exits: [1],
        started: false,
      });
      expect(await picture(url)).toEqual(before);
    });

    it('refuses a database not yet upgraded to its version, exits 1 and changes nothing', async () => {
      const url = await older();
      const before = await picture(url);

      expect(await worker(url)).toEqual({
        printed: [notUpgradedLine('The worker:')],
        exits: [1],
        started: false,
      });
      expect(await picture(url)).toEqual(before);
    });

    it('runs on a database that is up to date', async () => {
      const url = await upToDate();

      const running = await startTestWorker({
        databaseUrl: url,
        storageFolder: testStorageFolder(),
        queuePrefix: `refusals-${String(Date.now())}`,
        takesNoJobs: true,
        logger: new RecordingLogger(),
      });
      try {
        expect((await fetch(running.healthUrl)).status).toBe(200);
      } finally {
        await running.close();
      }
    });
  });

  describe.each([
    ['reset-password', ['reset-password', 'ann@example.com']],
    ['reencrypt-secrets', ['reencrypt-secrets']],
  ])('paperstack %s', (_, args) => {
    it('refuses a database a newer PaperStack upgraded, with and without its row, exits 1 and changes nothing', async () => {
      for (const [url, lines] of [
        [await newer('1.2.0'), newerLines('paperstack:')],
        [await newer(), unnamedNewerLines('paperstack:')],
      ] as const) {
        const before = await picture(url);

        expect(await paperstack(args, testApiEnv(url))).toMatchObject({
          code: 1,
          out: [],
          err: lines,
        });
        expect(await picture(url)).toEqual(before);
      }
    });

    it('refuses a database not yet upgraded to its version, exits 1 and changes nothing', async () => {
      const url = await older();
      const before = await picture(url);

      expect(await paperstack(args, testApiEnv(url))).toMatchObject({
        code: 1,
        out: [],
        err: [notUpgradedLine('paperstack:')],
      });
      expect(await picture(url)).toEqual(before);
    });

    it('says why under --json, with a code a script can branch on', async () => {
      const newerRun = await paperstack([...args, '--json'], testApiEnv(await newer('1.2.0')));
      const olderRun = await paperstack([...args, '--json'], testApiEnv(await older()));

      expect(newerRun.code).toBe(1);
      expect(newerRun.err.map((line) => JSON.parse(line) as unknown)).toEqual([
        { code: 'database_newer', detail: newerLines('paperstack:').join('\n') },
      ]);
      expect(olderRun.code).toBe(1);
      expect(olderRun.err.map((line) => JSON.parse(line) as unknown)).toEqual([
        { code: 'database_not_upgraded', detail: notUpgradedLine('paperstack:') },
      ]);
    });
  });

  it('paperstack reencrypt-secrets runs on a database that is up to date', async () => {
    expect(await paperstack(['reencrypt-secrets'], testApiEnv(await upToDate()))).toMatchObject({
      code: 0,
      out: ['re-encrypted 0, already current 0, can’t be read 0'],
      err: [],
    });
  });

  it('paperstack reset-password runs on a database that is up to date', async () => {
    expect(
      await paperstack(['reset-password', 'nobody@example.com'], testApiEnv(await upToDate())),
    ).toMatchObject({ code: 1, err: ['No user with the email nobody@example.com.'] });
  });
});
