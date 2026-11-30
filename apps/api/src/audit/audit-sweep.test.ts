import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { emptyAuditLogSql } from '../testing/audit.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner } from '../testing/users.js';

const now = new Date('2026-05-04T10:00:00.000Z');

describe('sweeping audit entries older than AUDIT_LOG_KEEP_DAYS', () => {
  let database: TestDatabase;
  let organizationId: string;
  let api: INestApplication | undefined;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    ({ organizationId } = await addOwner(database.getConnectionUri()));
  });

  beforeEach(async () => {
    await api?.close();
    api = undefined;
    await sql(emptyAuditLogSql);
  });

  afterAll(async () => {
    await api?.close();
    await database.stop();
  });

  /** Adds `count` entries (named `name`) that happened at `happenedAt`, straight into the database. */
  async function addEntries(name: string, happenedAt: string, count = 1): Promise<void> {
    await sql(`insert into audit_entries
        (organization_id, happened_at, activity, doer_kind, subject_kind, subject_id, subject_name)
      select '${organizationId}', '${happenedAt}', 'tag.created', 'system', 'tag', gen_random_uuid()::text, '${name}'
      from generate_series(1, ${String(count)})`);
  }

  /** Starts the api with its clock at `now` and `AUDIT_LOG_KEEP_DAYS` as given; it sweeps once at start. */
  async function startApiNow(keepDays: string | undefined, logger = new RecordingLogger()) {
    const clock = new TestClock();
    clock.set(now);
    api = await startApi(
      testApiEnv(
        database.getConnectionUri(),
        keepDays === undefined ? {} : { AUDIT_LOG_KEEP_DAYS: keepDays },
      ),
      { logger, createApp: swapProviders({ provide: Clock, useValue: clock }) },
    );
    return logger;
  }

  const entryNames = async () =>
    (await sql('select distinct subject_name from audit_entries order by subject_name')).map(
      (row) => String(row.subject_name),
    );

  it.each([
    ['not set', undefined],
    ['empty', ''],
  ])('deletes nothing while the setting is %s', async (_, keepDays) => {
    await addEntries('years ago', '2020-01-01T00:00:00Z');
    await addEntries('yesterday', '2026-05-03T10:00:00Z');

    await startApiNow(keepDays);

    expect(await entryNames()).toEqual(['years ago', 'yesterday']);
  });

  it('deletes only entries older than the cutoff, keeping the one exactly on the line', async () => {
    await addEntries('a moment too old', '2026-04-04T09:59:59.999Z');
    await addEntries('exactly on the line', '2026-04-04T10:00:00.000Z');
    await addEntries('yesterday', '2026-05-03T10:00:00Z');

    await startApiNow('30');

    expect(await entryNames()).toEqual(['exactly on the line', 'yesterday']);
  });

  it('deletes more old entries than one batch holds, logging the count and recording nothing', async () => {
    await addEntries('old', '2026-01-01T00:00:00Z', 25_000);
    await addEntries('recent', '2026-05-01T00:00:00Z');

    const logger = await startApiNow('30');

    expect(await sql('select count(*)::int as count from audit_entries')).toEqual([{ count: 1 }]);
    expect(await entryNames()).toEqual(['recent']);
    expect(logger.at('log')).toContainEqual(
      'Deleted 25000 audit entries older than 30 days (AUDIT_LOG_KEEP_DAYS)',
    );
  });
});
