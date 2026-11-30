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
import { noWaitingSlack, startValkeyGate, timed, type ValkeyGate } from '../testing/valkey-gate.js';
import { testCountPrefix } from '../testing/valkey.js';

const outageLine = "Lost the connection to Valkey; counting in this api's memory until it is back.";

describe('the flood limit while Valkey is down', () => {
  let database: TestDatabase;
  let gate: ValkeyGate;
  const apis: INestApplication[] = [];
  const logger = new RecordingLogger();
  const clock = new TestClock();
  const countPrefix = testCountPrefix();

  /** Boots an api on the gate, letting 3 signed-out requests a minute through per IP. */
  async function boot(): Promise<INestApplication> {
    const api = await startApi(
      testApiEnv(database.getConnectionUri(), {
        REDIS_URL: gate.url,
        RATE_LIMIT_SIGNED_OUT_PER_MINUTE: '3',
      }),
      {
        logger,
        createApp: swapProviders(
          { provide: Clock, useValue: clock },
          { provide: COUNT_PREFIX, useValue: countPrefix },
        ),
      },
    );
    apis.push(api);
    return api;
  }

  /** Statuses of `times` signed-out requests from one IP. */
  async function requests(api: INestApplication, times: number, ip: string): Promise<number[]> {
    const statuses: number[] = [];
    for (let i = 0; i < times; i++) {
      const response = await fetch(`${await api.getUrl()}/api/v1/me`, {
        headers: { 'x-forwarded-for': ip },
      });
      statuses.push(response.status);
    }
    return statuses;
  }

  const outageLines = () => logger.at('error').filter((line) => line.startsWith(outageLine));

  beforeAll(async () => {
    clock.set(new Date('2026-05-04T10:00:00.000Z'));
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    gate = await startValkeyGate();
  });

  afterAll(async () => {
    for (const api of apis) await api.close();
    await gate.stop();
    await database.stop();
  });

  it('counts in memory without waiting, logs once per outage, and goes back to Valkey when it is up', async () => {
    const api = await boot();

    const allowed = [401, 401, 401];
    const refused = Array.from({ length: 7 }, () => 429);
    const down = await timed(() => requests(api, 10, '203.0.113.1'));
    expect(down.answer).toEqual([...allowed, ...refused]);
    expect(outageLines()).toHaveLength(1);

    gate.open();
    // Back on Valkey, which never saw those requests: the IP has its whole allowance again.
    await expect
      .poll(async () => (await requests(api, 1, '203.0.113.1'))[0], { timeout: 10_000 })
      .toBe(401);
    expect(await requests(api, 3, '203.0.113.1')).toEqual([401, 401, 429]);
    // The same ten requests with Valkey up take about as long: the api never waited for it.
    const up = await timed(() => requests(api, 10, '203.0.113.3'));
    expect(up.answer).toEqual([...allowed, ...refused]);
    expect(down.took - up.took).toBeLessThan(noWaitingSlack(10));
    // Kept in Valkey, so a second api shares the count.
    const another = await boot();
    expect(await requests(another, 1, '203.0.113.1')).toEqual([429]);
    await apis.pop()?.close();
    expect(outageLines()).toHaveLength(1);

    gate.shut();
    expect(await requests(api, 1, '203.0.113.2')).toEqual([401]);
    expect(outageLines()).toHaveLength(2);
  });
});
