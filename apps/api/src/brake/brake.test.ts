import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { COUNT_PREFIX } from '../counts/count-store.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { TestClock } from '../testing/test-clock.js';
import { testCountPrefix } from '../testing/valkey.js';
import { addOwner, addPerson, deactivateMembership } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

const minutes = (count: number) => count * 60 * 1000;
const start = new Date('2026-05-04T10:00:00.000Z');

const tooManyAttempts = {
  type: 'about:blank',
  title: 'Too Many Requests',
  status: 429,
  code: 'too_many_attempts',
  detail: 'Too many sign-in attempts. Try again in a few minutes.',
};

describe('the brake on password guessing', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let logger: RecordingLogger;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  const clock = new TestClock();
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  /**
   * Boots a new api, as a restart would. Its counts start empty, under a key prefix of its own,
   * unless it is given the prefix of an api before it.
   */
  async function boot(countPrefix = testCountPrefix()): Promise<void> {
    logger = new RecordingLogger();
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      logger,
      createApp: swapProviders(
        { provide: Clock, useValue: clock },
        { provide: COUNT_PREFIX, useValue: countPrefix },
      ),
    });
  }

  async function post(path: string, body: unknown, ip: string) {
    const response = await fetch(`${await api.getUrl()}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      retryAfter: response.headers.get('retry-after'),
      body: (await response.json()) as Record<string, unknown>,
    };
  }

  const signIn = (email: string, password: string, ip = '203.0.113.1') =>
    post('/api/v1/session', { email, password }, ip);

  /** Wrong tries for one email from one IP, each answered with the one failure answer. */
  async function guess(times: number, email = owner.email, ip = '203.0.113.1'): Promise<void> {
    for (let i = 0; i < times; i++) {
      expect((await signIn(email, `wrong guess ${String(i)}`, ip)).status).toBe(401);
    }
  }

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
  });

  beforeEach(async () => {
    clock.set(start);
    await sql(emptyDatabaseSql);
    await boot();
    owner = await addOwner(database.getConnectionUri());
  });

  afterEach(async () => {
    await api.close();
  });

  afterAll(async () => {
    await database.stop();
  });

  describe('per email', () => {
    it('pauses an email after 5 wrong tries: the 6th gets 429 even with the right password', async () => {
      await guess(5);

      const response = await signIn('  ann@EXAMPLE.com ', owner.password);

      expect(response.status).toBe(429);
      expect(response.body).toEqual(tooManyAttempts);
      expect(response.retryAfter).toBe('900');
      expect(await sql(`select count(*)::int as count from sessions`)).toEqual([{ count: 0 }]);
    });

    it('pauses an unknown email exactly like a real one', async () => {
      await guess(5, 'nobody@example.com');

      const response = await signIn('nobody@example.com', 'one more guess');

      expect({ status: response.status, retryAfter: response.retryAfter }).toEqual({
        status: 429,
        retryAfter: '900',
      });
    });

    it('clears the count when a sign-in succeeds', async () => {
      await guess(4);
      expect((await signIn(owner.email, owner.password)).status).toBe(200);
      await guess(4);

      expect((await signIn(owner.email, owner.password)).status).toBe(200);
    });

    it('pauses only that email: another one still signs in from the same IP', async () => {
      await guess(5, 'nobody@example.com');

      expect((await signIn(owner.email, owner.password)).status).toBe(200);
    });

    it('counts the right password on a deactivated account as a wrong try, never clearing the count', async () => {
      const person = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
      await deactivateMembership(database.getConnectionUri(), person.membershipId);
      await guess(3, person.email);
      expect((await signIn(person.email, person.password)).status).toBe(403);
      expect((await signIn(person.email, person.password)).status).toBe(403);

      expect((await signIn(person.email, person.password)).status).toBe(429);
    });

    it('ends the pause 15 minutes after it started, and says how long is left', async () => {
      await guess(5);
      clock.set(new Date(start.getTime() + minutes(10)));
      expect((await signIn(owner.email, owner.password)).retryAfter).toBe('300');

      clock.set(new Date(start.getTime() + minutes(15)));
      expect((await signIn(owner.email, owner.password)).status).toBe(200);
    });

    it('logs a warning naming the user by id when the pause starts, never the email, IP or password', async () => {
      await guess(5, ' Ann@Example.com ', '198.51.100.7');

      const warnings = logger.at('warn');
      expect(warnings).toEqual([
        `Sign-in paused for 15 minutes for user ${owner.userId} after too many wrong tries`,
      ]);
      expect(warnings.join()).not.toMatch(/wrong guess|example\.com|198\.51/i);
    });

    it('names an email no user has as an unknown address when its pause starts', async () => {
      await guess(5, 'nobody@example.com');

      expect(logger.at('warn')).toEqual([
        'Sign-in paused for 15 minutes for an unknown address after too many wrong tries',
      ]);
    });
  });

  describe('per IP', () => {
    it('pauses an IP after 30 sign-in tries; another IP is unaffected', async () => {
      for (let i = 0; i < 30; i++) {
        const response = await signIn(`person${String(i)}@example.com`, 'a guess', '192.0.2.30');
        expect(response.status).toBe(401);
      }

      const paused = await signIn(owner.email, owner.password, '192.0.2.30');
      expect({ status: paused.status, body: paused.body, retryAfter: paused.retryAfter }).toEqual({
        status: 429,
        body: tooManyAttempts,
        retryAfter: '900',
      });
      expect(logger.at('warn')).toEqual([
        'Sign-in paused for 15 minutes for one IP address after too many tries',
      ]);
      expect((await signIn(owner.email, owner.password, '192.0.2.31')).status).toBe(200);
    });

    /** 30 sign-in tries, taking turns between `ips`, each answered 401. */
    async function tryFrom(ips: string[]): Promise<void> {
      for (let i = 0; i < 30; i++) {
        const ip = ips[i % ips.length] ?? '';
        expect((await signIn(`person${String(i)}@example.com`, 'a guess', ip)).status).toBe(401);
      }
    }

    it('counts every address in one IPv6 /64 as one IP, never logging the address', async () => {
      await tryFrom(['2001:db8:1:2::1', '2001:DB8:1:2:ffff:0:0:9', '2001:db8:1:2:0:0:0:abcd']);

      expect((await signIn(owner.email, owner.password, '2001:db8:1:2:9::7')).status).toBe(429);
      expect(logger.at('warn')).toEqual([
        'Sign-in paused for 15 minutes for one IP address after too many tries',
      ]);
      expect((await signIn(owner.email, owner.password, '2001:db8:1:3::1')).status).toBe(200);
    });

    it('counts an IPv4 address written as IPv6 (::ffff:) as that IPv4 address', async () => {
      await tryFrom(['::ffff:192.0.2.100', '192.0.2.100']);

      expect((await signIn(owner.email, owner.password, '::FFFF:192.0.2.100')).status).toBe(429);
      expect(logger.at('warn')).toEqual([
        'Sign-in paused for 15 minutes for one IP address after too many tries',
      ]);
    });

    it('counts every address that is not a valid IP as one shared unknown IP', async () => {
      await tryFrom(['not-an-ip', '999.1.1.1', 'also junk']);

      expect((await signIn(owner.email, owner.password, 'something else')).status).toBe(429);
      expect(logger.at('warn')).toEqual([
        'Sign-in paused for 15 minutes for one IP address after too many tries',
      ]);
      expect((await signIn(owner.email, owner.password, '192.0.2.101')).status).toBe(200);
    });

    it('counts tries refused as not valid (400) toward the IP pause too', async () => {
      for (let i = 0; i < 30; i++) {
        expect((await signIn(owner.email, '', '192.0.2.40')).status).toBe(400);
      }

      expect((await signIn(owner.email, owner.password, '192.0.2.40')).status).toBe(429);
    });
  });

  describe('setup', () => {
    const setupTry = (ip: string) =>
      post(
        '/api/v1/setup',
        {
          organizationName: 'Acme Docs',
          ownerName: 'Ann Lee',
          email: 'ann@example.com',
          password: 'correct horse battery staple',
          setupCode: 'AAAA-AAAA',
        },
        ip,
      );

    it('pauses setup from an IP on its 11th try in 15 minutes', async () => {
      await sql(emptyDatabaseSql);
      await api.close();
      await boot();
      for (let i = 0; i < 10; i++) {
        expect((await setupTry('192.0.2.50')).status).toBe(403);
      }

      const paused = await setupTry('192.0.2.50');
      expect({ status: paused.status, body: paused.body, retryAfter: paused.retryAfter }).toEqual({
        status: 429,
        body: tooManyAttempts,
        retryAfter: '900',
      });
      expect((await setupTry('192.0.2.51')).status).toBe(403);
    });
  });

  describe('invite links', () => {
    const inviteTooManyAttempts = {
      ...tooManyAttempts,
      detail: 'Too many tries. Try again in a few minutes.',
    };
    const lookUp = (ip: string, body: unknown = { token: 'made-up-token' }) =>
      post('/api/v1/invites/lookup', body, ip);
    const accept = (ip: string) =>
      post(
        '/api/v1/invites/accept',
        { token: 'made-up-token', name: 'Bo Chen', password: 'correct horse battery staple' },
        ip,
      );

    /** Lookup and accept tries from one IP, half each, every one answered 404 for a made-up link. */
    async function tryLinks(times: number, ip: string): Promise<void> {
      for (let i = 0; i < times; i++) {
        expect((await (i % 2 === 0 ? lookUp(ip) : accept(ip))).status).toBe(404);
      }
    }

    it('pauses an IP on its 31st lookup or accept try in 15 minutes; another IP is unaffected', async () => {
      await tryLinks(30, '192.0.2.60');

      for (const paused of [await lookUp('192.0.2.60'), await accept('192.0.2.60')]) {
        expect({ status: paused.status, body: paused.body, retryAfter: paused.retryAfter }).toEqual(
          { status: 429, body: inviteTooManyAttempts, retryAfter: '900' },
        );
      }
      expect(logger.at('warn')).toEqual([
        'Invite links paused for 15 minutes for one IP address after too many tries',
      ]);
      expect((await lookUp('192.0.2.61')).status).toBe(404);
    });

    it('counts tries refused as not valid (400) toward the pause too', async () => {
      for (let i = 0; i < 30; i++) {
        expect((await lookUp('192.0.2.70', { token: '' })).status).toBe(400);
      }

      expect((await lookUp('192.0.2.70')).status).toBe(429);
    });

    it('lets the IP try again once the 15-minute pause is over', async () => {
      await tryLinks(30, '192.0.2.80');
      clock.set(new Date(start.getTime() + minutes(10)));
      expect((await accept('192.0.2.80')).retryAfter).toBe('300');

      clock.set(new Date(start.getTime() + minutes(15)));
      expect((await lookUp('192.0.2.80')).status).toBe(404);
    });

    it('keeps its count apart from sign-in: a paused IP still signs in', async () => {
      await tryLinks(30, '192.0.2.90');

      expect((await signIn(owner.email, owner.password, '192.0.2.90')).status).toBe(200);
    });

    it('is not paused by sign-in tries from the same IP', async () => {
      for (let i = 0; i < 30; i++) {
        await signIn(`person${String(i)}@example.com`, 'a guess', '192.0.2.95');
      }
      expect((await signIn(owner.email, owner.password, '192.0.2.95')).status).toBe(429);

      expect((await lookUp('192.0.2.95')).status).toBe(404);
    });
  });

  it('keeps a pause when the api restarts, as its counts are kept in Valkey', async () => {
    const countPrefix = testCountPrefix();
    await api.close();
    await boot(countPrefix);
    await guess(5);
    await api.close();
    await boot(countPrefix);

    const response = await signIn(owner.email, owner.password);

    expect({ status: response.status, retryAfter: response.retryAfter }).toEqual({
      status: 429,
      retryAfter: '900',
    });
  });
});
