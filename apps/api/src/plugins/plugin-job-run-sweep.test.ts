import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner } from '../testing/users.js';

const now = new Date('2026-05-04T10:00:00.000Z');

// Sara (the Owner, Ann Lee here) ran "Auto-tag by file type" many times. Runs that ended more than
// 30 days ago go with their items; recent ones and runs still waiting or running stay.
describe('sweeping job runs that ended more than 30 days ago', () => {
  let database: TestDatabase;
  let installedPluginId: string;
  let organizationId: string;
  let api: INestApplication | undefined;
  const sql = (statement: string, values?: unknown[]) =>
    queryTestDatabase(database.getConnectionUri(), statement, values);

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    const owner = await addOwner(database.getConnectionUri());
    organizationId = owner.organizationId;
    const [installed] = await sql(
      `insert into installed_plugins (organization_id, name, version, installed_by)
       values ($1, 'auto-tag', '1.0.0', $2) returning id::text`,
      [organizationId, owner.userId],
    );
    installedPluginId = String(installed?.id);
  });

  beforeEach(async () => {
    await api?.close();
    api = undefined;
    await sql('truncate plugin_job_runs cascade');
  });

  afterAll(async () => {
    await api?.close();
    await database.stop();
  });

  /**
   * Saves a run of job `job` straight into the database, created on 2020-01-01, in `state`, ended
   * at `endedAt` (empty while live), with one failed item; `count` such runs. A stopped run was
   * stopped by turning the plugin off.
   */
  async function addRuns(job: string, state: string, endedAt: string | null, count = 1) {
    await sql(
      `with added as (
         insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input,
           started_how, state, stopped_why, item_count, failed_count, created_at, started_at,
           ended_at)
         select $1, $2, 'auto-tag', $3, 'null'::jsonb, 'event', $4,
           case when $4::text = 'stopped' then 'plugin_off' end, 1, 1, '2020-01-01T00:00:00Z',
           '2020-01-01T00:00:00Z', $5
         from generate_series(1, $6::int)
         returning id)
       insert into plugin_job_items (run_id, item, position, state, error)
       select id, 'broken', 0, 'failed', 'Could not read it' from added`,
      [organizationId, installedPluginId, job, state, endedAt, count],
    );
  }

  /** Starts the api with its clock at `now`; it sweeps once at start. */
  async function startApiNow(logger = new RecordingLogger()) {
    const clock = new TestClock();
    clock.set(now);
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      logger,
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    return logger;
  }

  /** The jobs still having runs, each with its state and how many items it still has. */
  const kept = async () =>
    (
      await sql(`select r.job, r.state, count(i.item)::int as items
        from plugin_job_runs r left join plugin_job_items i on i.run_id = r.id
        group by r.id order by r.job`)
    ).map((row) => `${String(row.job)} (${String(row.state)}, ${String(row.items)} items)`);

  it('deletes final runs that ended more than 30 days ago with their items, keeping one ended 29 days ago and one exactly on the line', async () => {
    await addRuns('finished-long-ago', 'finished', '2026-04-04T09:59:59.999Z');
    await addRuns('with-failures-long-ago', 'finished_with_failures', '2026-03-01T00:00:00Z');
    await addRuns('failed-long-ago', 'failed', '2026-03-01T00:00:00Z');
    await addRuns('stopped-long-ago', 'stopped', '2026-03-01T00:00:00Z');
    await addRuns('exactly-on-the-line', 'finished_with_failures', '2026-04-04T10:00:00.000Z');
    await addRuns('twenty-nine-days-ago', 'failed', '2026-04-05T10:00:00.000Z');

    await startApiNow();

    expect(await kept()).toEqual([
      'exactly-on-the-line (finished_with_failures, 1 items)',
      'twenty-nine-days-ago (failed, 1 items)',
    ]);
    expect(await sql('select count(*)::int as count from plugin_job_items')).toEqual([
      { count: 2 },
    ]);
  });

  it('keeps waiting and running runs, however old', async () => {
    await addRuns('waiting', 'waiting', null);
    await addRuns('running', 'running', null);

    await startApiNow();

    expect(await kept()).toEqual(['running (running, 1 items)', 'waiting (waiting, 1 items)']);
  });

  it('deletes more old runs than one batch holds, logging the count', async () => {
    await addRuns('old', 'finished_with_failures', '2026-01-01T00:00:00Z', 2_500);
    await addRuns('recent', 'finished_with_failures', '2026-05-01T00:00:00Z');

    const logger = await startApiNow();

    expect(await kept()).toEqual(['recent (finished_with_failures, 1 items)']);
    expect(logger.at('log')).toContainEqual(
      'Deleted 2500 plugin job runs that ended more than 30 days ago',
    );
  });
});
