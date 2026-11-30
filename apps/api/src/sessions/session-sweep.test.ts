import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

describe('sweeping expired sessions and reset links', () => {
  let database: TestDatabase;
  let api: INestApplication | undefined;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
  });

  afterAll(async () => {
    await api?.close();
    await database.stop();
  });

  it('deletes expired sessions when the api starts, and keeps live ones', async () => {
    const owner = await addOwner(database.getConnectionUri());
    await sql(`insert into sessions (token_hash, user_id, created_at, last_seen_at, expires_at) values
      ('ended-long-ago', '${owner.userId}', '2026-04-01T10:00Z', '2026-04-01T10:00Z', '2026-04-15T10:00Z'),
      ('ended-just-now', '${owner.userId}', '2026-04-20T10:00Z', '2026-04-20T10:00Z', '2026-05-04T10:00Z'),
      ('still-live',     '${owner.userId}', '2026-04-20T10:00Z', '2026-04-20T10:00:01Z', '2026-05-04T10:00:01Z')`);
    const clock = new TestClock();
    clock.set(new Date('2026-05-04T10:00:00.000Z'));

    api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });

    expect(await sql(`select token_hash from sessions`)).toEqual([{ token_hash: 'still-live' }]);
  });

  it('deletes expired reset links too, and keeps live ones', async () => {
    await api?.close();
    await sql(emptyDatabaseSql);
    const owner = await addOwner(database.getConnectionUri());
    const [other] = await sql(`insert into users (name, email, password_hash)
      values ('Mo Diaz', 'mo@example.com', 'x') returning id::text`);
    await sql(`insert into password_resets (user_id, link_hash, created_at, expires_at) values
      ('${owner.userId}', 'expired', '2026-05-04T08:59:00Z', '2026-05-04T09:59:00Z'),
      ('${String(other?.id)}', 'live', '2026-05-04T09:30:00Z', '2026-05-04T10:30:00Z')`);
    const clock = new TestClock();
    clock.set(new Date('2026-05-04T10:00:00.000Z'));

    api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });

    expect(await sql(`select link_hash from password_resets`)).toEqual([{ link_hash: 'live' }]);
  });
});
