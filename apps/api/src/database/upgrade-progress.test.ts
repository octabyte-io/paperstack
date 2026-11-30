import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import journal from '../../drizzle/meta/_journal.json' with { type: 'json' };
import { SecretsKey } from '../secrets/secrets.js';
import { startApi } from '../start-api.js';
import { addDataPlugin, notesTable } from '../testing/data-plugins.js';
import { migratePluginUpTo, migrateUpTo } from '../testing/migrations.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import {
  queryTestDatabase,
  startEmptyTestDatabase,
  type TestDatabase,
} from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { testApiEnv, testSecretsKey } from '../testing/test-api-env.js';
import { SkippingClock } from '../testing/test-clock.js';
import { addOwner } from '../testing/users.js';
import { paperstackVersion } from '../version.js';

// A long but healthy upgrade says it is still working, so it never looks like a failure. The
// test holds a lock a pending migration needs, so the upgrade waits while the test moves the clock.

const own = paperstackVersion;
const lastRun = '0068_paperstack_versions';
const pendingSteps =
  journal.entries.length - journal.entries.findIndex(({ tag }) => tag === lastRun) - 1;

/** The upgrade's own lines among what the api logged. */
const upgradeLines = (logger: RecordingLogger) =>
  logger
    .at('log')
    .filter((line) => /^(Upgrading the database|Still upgrading|Upgraded the database)/.test(line));

describe('the lines a start with an upgrade logs', () => {
  const databases: TestDatabase[] = [];
  const apis: INestApplication[] = [];

  const emptyDatabase = async () => {
    const database = await startEmptyTestDatabase();
    databases.push(database);
    return database.getConnectionUri();
  };

  const start = async (
    url: string,
    logger: RecordingLogger,
    clock = new SkippingClock(),
    env: NodeJS.ProcessEnv = {},
  ) => {
    const api = await startApi(testApiEnv(url, env), { logger, clock });
    apis.push(api);
    return api;
  };

  afterAll(async () => {
    await Promise.all(apis.map((api) => api.close()));
    await Promise.all(databases.map((database) => database.stop()));
  });

  it('says it starts, that it is still upgrading every 30 s, and when it is done', async () => {
    const url = await emptyDatabase();
    await migrateUpTo(url, lastRun);
    await queryTestDatabase(
      url,
      `insert into paperstack_versions (version) values ('0.11.0'), ('0.12.0')`,
    );
    // 0069 changes this table, so the upgrade waits for the lock the test holds.
    const holder = new pg.Client({ connectionString: url });
    await holder.connect();
    await holder.query('begin');
    await holder.query('lock table plugin_job_runs in access share mode');
    const logger = new RecordingLogger();
    const clock = new SkippingClock();

    const starting = start(url, logger, clock);
    const startLine = `Upgrading the database from PaperStack 0.12.0 to PaperStack ${own} (${String(pendingSteps)} steps). This can take a while on a big database: leave PaperStack running.`;
    await expect.poll(() => upgradeLines(logger), { timeout: 10_000 }).toEqual([startLine]);
    clock.skip(30_000);
    await expect
      .poll(() => upgradeLines(logger), { timeout: 5000 })
      .toEqual([startLine, 'Still upgrading (1 min)…']);
    clock.skip(90_000);
    await expect
      .poll(() => upgradeLines(logger), { timeout: 5000 })
      .toEqual([startLine, 'Still upgrading (1 min)…', 'Still upgrading (2 min)…']);
    await holder.query('rollback');
    await holder.end();
    await starting;

    expect(upgradeLines(logger)).toEqual([
      startLine,
      'Still upgrading (1 min)…',
      'Still upgrading (2 min)…',
      `Upgraded the database to PaperStack ${own} in 2 min.`,
    ]);
  }, 30_000);

  it('says “your previous PaperStack” when no version started on the database before', async () => {
    const url = await emptyDatabase();
    await migrateUpTo(url, lastRun);
    const logger = new RecordingLogger();

    await start(url, logger);

    expect(upgradeLines(logger)).toEqual([
      `Upgrading the database from your previous PaperStack to PaperStack ${own} (${String(pendingSteps)} steps). This can take a while on a big database: leave PaperStack running.`,
      `Upgraded the database to PaperStack ${own} in less than 1 min.`,
    ]);
  });

  it('says nothing when nothing is pending, nor when it sets up an empty database', async () => {
    const url = await emptyDatabase();
    const first = new RecordingLogger();
    await (await startApi(testApiEnv(url), { logger: first })).close();
    const again = new RecordingLogger();

    await start(url, again);

    expect(upgradeLines(first)).toEqual([]);
    expect(upgradeLines(again)).toEqual([]);
  });

  it('names the plugins held off at the end of an upgrade, and not at a start that upgrades nothing', async () => {
    const url = await emptyDatabase();
    await migrateUpTo(url, lastRun);
    const { organizationId, userId } = await addOwner(url);
    // Its data ran a migration its folder, put back to an older one, doesn't have.
    const name = 'held-upgrade';
    const folder = TestPluginsFolder.make();
    await addDataPlugin(folder, name, {
      '0000_notes': [notesTable],
      '0001_note_tags': ['ALTER TABLE "notes" ADD COLUMN "tag" text;'],
    });
    await migratePluginUpTo(url, {
      name,
      pluginFolder: join(folder.path, name),
      lastTag: '0001_note_tags',
      key: new SecretsKey(testSecretsKey),
    });
    await queryTestDatabase(
      url,
      `insert into installed_plugins (organization_id, name, version, installed_by, installed_at)
       values ($1, $2, '1.0.0', $3, now())`,
      [organizationId, name, userId],
    );
    await addDataPlugin(folder, name, { '0000_notes': [notesTable] });
    const env = { PLUGINS_PATH: folder.path };
    const upgrading = new RecordingLogger();
    const heldLine = `1 plugin is held off: ${name} (Data is newer than this plugin). See Settings → Plugins.`;
    const heldLines = (logger: RecordingLogger) =>
      logger.entries.filter(({ message }) => /^\d+ plugins? (is|are) held off:/.test(message));

    await (await start(url, upgrading, undefined, env)).close();
    const again = new RecordingLogger();
    await start(url, again, undefined, env);

    expect(heldLines(upgrading)).toEqual([{ level: 'warn', message: heldLine }]);
    const messages = upgrading.entries.map(({ message }) => message);
    expect(messages.indexOf(heldLine)).toBe(
      messages.indexOf(`Upgraded the database to PaperStack ${own} in less than 1 min.`) + 1,
    );
    expect(heldLines(again)).toEqual([]);
  });
});
