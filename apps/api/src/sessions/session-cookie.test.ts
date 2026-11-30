import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { emptyDatabaseSql } from '../testing/audit.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner } from '../testing/users.js';

const https = { 'x-forwarded-proto': 'https' };

const warning =
  'A sign-in arrived over http while PUBLIC_URL is https, so the browser got the plain session cookie without Secure. Your proxy is probably not sending X-Forwarded-Proto: see "Check your cookie is secure" on the HTTPS and your proxy page of the Server guide.';

describe('the warning for a sign-in over http on an https install', () => {
  let database: TestDatabase;
  const apis: INestApplication[] = [];
  const clock = new TestClock();
  const signInTime = new Date('2026-05-04T10:00:00.000Z');

  /** Boots an api with `PUBLIC_URL` set to `publicUrl`, logging into a fresh recorder. */
  async function boot(publicUrl: string) {
    const logger = new RecordingLogger();
    const api = await startApi(testApiEnv(database.getConnectionUri(), { PUBLIC_URL: publicUrl }), {
      logger,
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    clock.set(signInTime);
    apis.push(api);
    const url = await api.getUrl();
    const owner = await addOwner(database.getConnectionUri());
    const signIn = async (headers: Record<string, string> = {}) => {
      const response = await fetch(`${url}/api/v1/session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ email: owner.email, password: owner.password }),
      });
      expect(response.status).toBe(200);
      return response.headers.getSetCookie()[0] ?? '';
    };
    const visit = (headers: Record<string, string>) =>
      fetch(`${url}/api/v1/me`, { headers }).then((response) => ({
        status: response.status,
        cookie: response.headers.getSetCookie()[0] ?? '',
      }));
    return { logger, signIn, visit };
  }

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
  });

  afterEach(async () => {
    for (const api of apis.splice(0)) await api.close();
    await queryTestDatabase(database.getConnectionUri(), emptyDatabaseSql);
  });

  afterAll(async () => {
    await database.stop();
  });

  it('warns once per run for an http sign-in while PUBLIC_URL is https, and signs in all the same', async () => {
    const { logger, signIn } = await boot('https://docs.example.com');

    expect(await signIn()).toMatch(/^paperstack_session=/);
    expect(await signIn()).toMatch(/^paperstack_session=/);

    expect(logger.at('warn')).toEqual([warning]);
  });

  it('says nothing when a visit over http re-sends the plain cookie of a longer session', async () => {
    const { logger, signIn, visit } = await boot('https://docs.example.com');
    const token = (await signIn(https)).split(';')[0]?.split('=')[1] ?? '';
    clock.set(new Date(signInTime.getTime() + 61 * 60 * 1000));

    const extended = await visit({ cookie: `paperstack_session=${token}` });

    expect(extended.status).toBe(200);
    expect(extended.cookie).toMatch(/^paperstack_session=/);
    expect(logger.at('warn')).toEqual([]);
  });

  it('says nothing for an https sign-in on an https install', async () => {
    const { logger, signIn } = await boot('https://docs.example.com');

    expect(await signIn(https)).toMatch(/^__Host-paperstack_session=/);

    expect(logger.at('warn')).toEqual([]);
  });

  it('says nothing for an http sign-in on an http install, as on a home network', async () => {
    const { logger, signIn } = await boot('http://192.168.1.20:3000');

    expect(await signIn()).toMatch(/^paperstack_session=/);

    expect(logger.at('warn')).toEqual([]);
  });
});
