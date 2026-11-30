import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { COUNT_PREFIX } from '../counts/count-store.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner } from '../testing/users.js';
import { noWaitingSlack, startValkeyGate, timed, type ValkeyGate } from '../testing/valkey-gate.js';
import { testCountPrefix } from '../testing/valkey.js';

const outageLine = "Lost the connection to Valkey; counting in this api's memory until it is back.";

describe('the brake while Valkey is down', () => {
  let database: TestDatabase;
  let gate: ValkeyGate;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  const apis: INestApplication[] = [];
  const logger = new RecordingLogger();
  const clock = new TestClock();
  const countPrefix = testCountPrefix();

  /** Boots an api on `redisUrl`, counting under this file's key prefix. */
  async function boot(redisUrl: string, log = new RecordingLogger()): Promise<INestApplication> {
    const api = await startApi(testApiEnv(database.getConnectionUri(), { REDIS_URL: redisUrl }), {
      logger: log,
      createApp: swapProviders(
        { provide: Clock, useValue: clock },
        { provide: COUNT_PREFIX, useValue: countPrefix },
      ),
    });
    apis.push(api);
    return api;
  }

  async function signIn(
    api: INestApplication,
    email: string,
    password: string,
    ip = '203.0.113.1',
  ) {
    const response = await fetch(`${await api.getUrl()}/api/v1/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify({ email, password }),
    });
    return { status: response.status, retryAfter: response.headers.get('retry-after') };
  }

  async function guess(api: INestApplication, email: string): Promise<void> {
    for (let i = 0; i < 5; i++) {
      expect((await signIn(api, email, `wrong guess ${String(i)}`)).status).toBe(401);
    }
  }

  const outageLines = () => logger.at('error').filter((line) => line.startsWith(outageLine));

  beforeAll(async () => {
    clock.set(new Date('2026-05-04T10:00:00.000Z'));
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    gate = await startValkeyGate();
    owner = await addOwner(database.getConnectionUri());
  });

  afterAll(async () => {
    for (const api of apis) await api.close();
    await gate.stop();
    await database.stop();
  });

  it('brakes from memory without waiting, logs once per outage, and goes back to Valkey when it is up', async () => {
    const api = await boot(gate.url, logger);

    // Six tries, so the brake has to count (and refuse) six times.
    const down = await timed(async () => {
      await guess(api, owner.email);
      return signIn(api, owner.email, owner.password);
    });
    expect(down.answer).toEqual({ status: 429, retryAfter: '900' });
    expect(outageLines()).toHaveLength(1);

    gate.open();
    // Back on Valkey, which never saw those tries: the email signs in again.
    await expect
      .poll(async () => (await signIn(api, owner.email, owner.password)).status, {
        timeout: 10_000,
      })
      .toBe(200);
    // The same six tries with Valkey up take about as long: the api never waited for it.
    const up = await timed(async () => {
      await guess(api, 'nobody@example.com');
      return signIn(api, 'nobody@example.com', 'one guess too many');
    });
    expect(up.answer.status).toBe(429);
    expect(down.took - up.took).toBeLessThan(noWaitingSlack(6));
    // Nest's loggers write to the last api booted, so the second api shares the first one's log.
    const another = await boot(gate.url, logger);
    expect((await signIn(another, 'nobody@example.com', 'one more guess')).status).toBe(429);
    await apis.pop()?.close();
    expect(outageLines()).toHaveLength(1);

    gate.shut();
    // From another IP: while the api reconnected, the polls above were counted in memory against
    // the first one, and on a slow machine there can be enough of them to pause it.
    expect((await signIn(api, owner.email, 'a guess', '203.0.113.2')).status).toBe(401);
    expect(outageLines()).toHaveLength(2);
  });
});
