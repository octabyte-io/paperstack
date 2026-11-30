import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, signIn } from '../testing/users.js';

const minutes = (count: number) => count * 60 * 1000;
const start = new Date('2026-03-01T09:00:00.000Z');

const emailEnv = (host: string, port: number): NodeJS.ProcessEnv => ({
  SMTP_HOST: host,
  SMTP_PORT: String(port),
  SMTP_SECURITY: 'none',
  SMTP_FROM_ADDRESS: 'paperstack@example.com',
  PUBLIC_URL: 'https://docs.example.com',
});

const tooManyTestEmails = (minutesLeft: number) => ({
  type: 'about:blank',
  title: 'Too Many Requests',
  status: 429,
  code: 'too_many_test_emails',
  detail: `Too many test emails. Try again in about ${String(minutesLeft)} minutes.`,
});

describe('the brake on test emails', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let api: INestApplication;
  let ann: string;
  let mo: string;
  const clock = new TestClock();

  /** Boots the api sending through `host:port`, with Ann (Owner) and Mo (Admin) signed in. */
  async function boot(host: string, port: number): Promise<void> {
    api = await startApi(testApiEnv(database.getConnectionUri(), emailEnv(host, port)), {
      logger: new RecordingLogger(),
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    const url = await api.getUrl();
    ann = await signIn(url, { email: 'Ann@Example.com', password: 'correct horse battery staple' });
    mo = await signIn(url, { email: 'mo@example.com', password: 'quiet river stone path' });
  }

  async function sendTest(cookie: string, body: unknown = { to: 'it@example.com' }) {
    const response = await fetch(`${await api.getUrl()}/api/v1/email/test`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      retryAfter: response.headers.get('retry-after'),
      body: (await response.json()) as Record<string, unknown>,
    };
  }

  async function sendFive(cookie: string): Promise<number[]> {
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await sendTest(cookie)).status);
    return statuses;
  }

  beforeAll(async () => {
    [database, mailpit] = await Promise.all([startTestDatabase(), startTestMailpit()]);
    await migrateDatabase(database.getConnectionUri());
    const { organizationId } = await addOwner(database.getConnectionUri());
    await addPerson(database.getConnectionUri(), organizationId, 'admin');
  });

  beforeEach(() => {
    clock.set(start);
  });

  afterEach(async () => {
    await api.close();
  });

  afterAll(async () => {
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  it('answers the 6th test email in 10 minutes 429, before sending it', async () => {
    await boot(mailpit.smtp.host, mailpit.smtp.port);
    expect(await sendFive(ann)).toEqual([200, 200, 200, 200, 200]);
    await mailpit.clear();

    const sixth = await sendTest(ann, { to: 'sixth@example.com' });

    expect(sixth).toEqual({ status: 429, retryAfter: '600', body: tooManyTestEmails(10) });
    expect(await mailpit.latestTo('sixth@example.com')).toBeUndefined();
  });

  it('says how long is left, and lets test emails through again after the window', async () => {
    await boot(mailpit.smtp.host, mailpit.smtp.port);
    await sendFive(ann);

    clock.set(new Date(start.getTime() + minutes(7) + 10_000));
    expect(await sendTest(ann)).toEqual({
      status: 429,
      retryAfter: '170',
      body: tooManyTestEmails(3),
    });

    clock.set(new Date(start.getTime() + minutes(10)));
    expect((await sendTest(ann)).status).toBe(200);
  });

  it('brakes each user on their own', async () => {
    await boot(mailpit.smtp.host, mailpit.smtp.port);
    await sendFive(ann);

    expect((await sendTest(mo)).status).toBe(200);
  });

  it('answers before checking the body, and counts tries with a bad body', async () => {
    await boot(mailpit.smtp.host, mailpit.smtp.port);
    for (let i = 0; i < 5; i++) expect((await sendTest(ann, { to: 'nope' })).status).toBe(400);

    expect((await sendTest(ann, { to: 'nope', cc: 'extra' })).status).toBe(429);
  });

  it('counts failed sends too', async () => {
    // Port 9 (discard) on this machine: nothing listens there, so every send fails.
    await boot('127.0.0.1', 9);
    const failed = await sendFive(ann);
    expect(failed.every((status) => status >= 500)).toBe(true);

    expect((await sendTest(ann)).status).toBe(429);
  });
});
