import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, signIn } from '../testing/users.js';

const publicUrl = 'https://docs.example.com';
const seconds = (count: number) => count * 1000;
const minutes = (count: number) => count * 60 * 1000;
const days = (count: number) => count * 24 * 60 * minutes(1);
const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');

/** The settings a self-hoster would put in `.env` to send through `host:port`. */
const emailEnv = (host: string, port: number): NodeJS.ProcessEnv => ({
  SMTP_HOST: host,
  SMTP_PORT: String(port),
  SMTP_SECURITY: 'none',
  SMTP_FROM_ADDRESS: 'paperstack@example.com',
  PUBLIC_URL: publicUrl,
});

const linkDead = {
  type: 'about:blank',
  title: 'Not Found',
  status: 404,
  code: 'verify_link_dead',
  detail: 'This verify link no longer works. Sign in and send a new one from your profile.',
};

interface Answer {
  status: number;
  setCookie: string[];
  retryAfter: string | null;
  body: unknown;
}

describe('using a verify link', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let url: string;
  let cookie: string;
  const clock = new TestClock();
  const running: INestApplication[] = [];
  const sql = (statement: string, values?: unknown[]) =>
    queryTestDatabase(database.getConnectionUri(), statement, values);

  /** Boots the real api with `env`, answering its address. */
  async function boot(env: NodeJS.ProcessEnv): Promise<string> {
    const api = await startApi(testApiEnv(database.getConnectionUri(), env), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    running.push(api);
    return api.getUrl();
  }

  async function post(path: string, init: { body?: string; headers?: Record<string, string> }) {
    const response = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...init.headers },
      body: init.body,
    });
    const text = await response.text();
    return {
      status: response.status,
      setCookie: response.headers.getSetCookie(),
      retryAfter: response.headers.get('retry-after'),
      body: text === '' ? undefined : (JSON.parse(text) as unknown),
    };
  }

  /** Presses "Verify email address" with `body`, signed out unless a cookie is given. */
  const confirmWith = (body: unknown, headers: Record<string, string> = {}): Promise<Answer> =>
    post('/api/v1/email-verification/confirm', { body: JSON.stringify(body), headers });

  const confirm = (token: string, headers: Record<string, string> = {}) =>
    confirmWith({ token }, headers);

  /** Sends Ann a verify link from the api at `at` and answers its token. */
  async function sendLink(at = url): Promise<string> {
    await mailpit.clear();
    const response = await fetch(`${at}/api/v1/me/email-verification`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(response.status).toBe(204);
    const email = await mailpit.latestTo('Ann@Example.com');
    const token = /\/verify-email#([\w-]+)/.exec(email?.Text ?? '')?.[1];
    if (token === undefined) throw new Error('No verify link came');
    return token;
  }

  /** Ann's own signed-in data, as the web reads it. */
  async function emailVerified(): Promise<unknown> {
    const response = await fetch(`${url}/api/v1/me`, { headers: { cookie } });
    const body = (await response.json()) as { user: { emailVerified: boolean } };
    return body.user.emailVerified;
  }

  const verifiedAt = async () =>
    (await sql('select verified_at from users where id = $1', [owner.userId]))[0]?.verified_at;

  beforeAll(async () => {
    [database, mailpit] = await Promise.all([startTestDatabase(), startTestMailpit()]);
    await migrateDatabase(database.getConnectionUri());
    owner = await addOwner(database.getConnectionUri());
    clock.set(new Date('2026-03-01T09:00:00.000Z'));
    url = await boot(emailEnv(mailpit.smtp.host, mailpit.smtp.port));
    cookie = await signIn(url, owner);
  });

  afterAll(async () => {
    await Promise.all(running.map((started) => started.close()));
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  beforeEach(async () => {
    await sql('delete from verify_links');
    await sql('update users set verified_at = null');
  });

  afterEach(() => {
    // Past the brakes' 15 minutes, so each test starts with fresh counts.
    clock.set(new Date(clock.now().getTime() + minutes(15)));
  });

  it('verifies the user signed out, using up the link, and never sets a cookie', async () => {
    const token = await sendLink();

    expect(await confirm(token)).toEqual({
      status: 204,
      setCookie: [],
      retryAfter: null,
      body: undefined,
    });
    expect(await emailVerified()).toBe(true);
    expect(await verifiedAt()).toEqual(clock.now());
    expect(await sql('select * from verify_links')).toEqual([]);
  });

  it('verifies the user in a signed-in browser too, leaving its session as it was', async () => {
    const token = await sendLink();

    const answer = await confirm(token, { cookie });

    expect({ status: answer.status, setCookie: answer.setCookie }).toEqual({
      status: 204,
      setCookie: [],
    });
    expect(await emailVerified()).toBe(true);
  });

  it('never moves an earlier verified date', async () => {
    const token = 'a-link-made-before-ann-was-verified';
    await sql(
      `insert into verify_links (user_id, link_hash, expires_at, created_at)
       values ($1, $2, $3, $3)`,
      [owner.userId, sha256(token), new Date(clock.now().getTime() + days(1))],
    );
    const earlier = new Date('2026-02-01T00:00:00.000Z');
    await sql('update users set verified_at = $1', [earlier]);

    expect((await confirm(token)).status).toBe(204);
    expect(await verifiedAt()).toEqual(earlier);
    expect(await sql('select * from verify_links')).toEqual([]);
  });

  describe('a dead link: 404 verify_link_dead, alike for every kind', () => {
    it('refuses a used link', async () => {
      const token = await sendLink();
      await confirm(token);

      expect((await confirm(token)).body).toEqual(linkDead);
    });

    it('refuses a link 3 days and 1 second after it was made, leaving the user unverified', async () => {
      const token = await sendLink();
      clock.set(new Date(clock.now().getTime() + days(3) + seconds(1)));

      expect((await confirm(token)).body).toEqual(linkDead);
      expect(await emailVerified()).toBe(false);
    });

    it('refuses an older link after a resend, while the newest works', async () => {
      const older = await sendLink();
      const newest = await sendLink();

      expect((await confirm(older)).body).toEqual(linkDead);
      expect((await confirm(newest)).status).toBe(204);
    });

    it('refuses a made-up token, whatever its shape', async () => {
      await sendLink();

      for (const token of ['made-up-token', '', 'not base64url! %%']) {
        expect((await confirm(token)).body).toEqual(linkDead);
      }
      expect(await emailVerified()).toBe(false);
    });
  });

  describe('after a failed send', () => {
    it('still verifies with the older link when email was not set up', async () => {
      const token = await sendLink();
      const notSetUp = await boot({});
      const refused = await fetch(`${notSetUp}/api/v1/me/email-verification`, {
        method: 'POST',
        headers: { cookie },
      });
      expect(refused.status).toBe(409);

      expect((await confirm(token)).status).toBe(204);
    });

    it('still verifies with the older link when the mail server did not take the email', async () => {
      const token = await sendLink();
      // Port 9 (discard) on this machine: nothing listens there.
      const broken = await boot(emailEnv('127.0.0.1', 9));
      const refused = await fetch(`${broken}/api/v1/me/email-verification`, {
        method: 'POST',
        headers: { cookie },
      });
      expect(refused.status).toBe(502);

      expect((await confirm(token)).status).toBe(204);
    });
  });

  it('answers 400 validation_failed only for a missing or non-string token', async () => {
    for (const body of [{}, { token: 42 }, { token: null }, { token: ['abc'] }]) {
      const answer = await confirmWith(body);
      expect(answer.status).toBe(400);
      expect(answer.body).toMatchObject({ code: 'validation_failed' });
    }
  });

  describe('the brake on guessing links', () => {
    const fromIp = (ip: string, body: unknown = { token: 'made-up-token' }) =>
      confirmWith(body, { 'x-forwarded-for': ip });

    it('pauses an IP on its 31st try in 15 minutes, malformed tries counted, and lets it try after', async () => {
      for (let i = 0; i < 30; i++) {
        const body = i % 2 === 0 ? { token: 'made-up-token' } : {};
        expect((await fromIp('192.0.2.10', body)).status).toBe(i % 2 === 0 ? 404 : 400);
      }

      expect(await fromIp('192.0.2.10')).toEqual({
        status: 429,
        setCookie: [],
        retryAfter: '900',
        body: {
          type: 'about:blank',
          title: 'Too Many Requests',
          status: 429,
          code: 'too_many_attempts',
          detail: 'Too many tries. Try again in a few minutes.',
        },
      });
      expect((await fromIp('192.0.2.11')).status).toBe(404);

      clock.set(new Date(clock.now().getTime() + minutes(15)));
      expect((await fromIp('192.0.2.10')).status).toBe(404);
    });
  });
});
