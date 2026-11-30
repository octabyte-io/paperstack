import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { TestClock } from '../testing/test-clock.js';
import {
  addOwner,
  addPerson,
  deactivateMembership,
  signIn as signInPerson,
} from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

const https = { 'x-forwarded-proto': 'https' };

describe('the signed-in guard and GET /api/v1/me', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  const clock = new TestClock();
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  async function call(path: string, init: RequestInit = {}) {
    const response = await fetch(`${await api.getUrl()}${path}`, init);
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      cookies: response.headers.getSetCookie(),
      body: (text ? JSON.parse(text) : undefined) as unknown,
    };
  }

  /** Signs the owner in and returns the `Set-Cookie` header the api answered with. */
  async function signIn(headers: Record<string, string> = {}): Promise<string> {
    const { status, cookies } = await call('/api/v1/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ email: owner.email, password: owner.password }),
    });
    expect(status).toBe(200);
    return cookies[0] ?? '';
  }

  /** The `name=value` part of a `Set-Cookie` header, as a browser sends it back. */
  const sentBack = (setCookie: string) => setCookie.split(';')[0] ?? '';

  const me = (cookie?: string, headers: Record<string, string> = {}) =>
    call('/api/v1/me', { headers: { ...headers, ...(cookie && { cookie }) } });

  const notSignedIn = {
    status: 401,
    body: {
      type: 'about:blank',
      title: 'Unauthorized',
      status: 401,
      code: 'not_signed_in',
      detail: 'Sign in to continue.',
    },
  };

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
  });

  beforeEach(async () => {
    clock.set(new Date('2026-05-04T10:00:00.000Z'));
    await sql(emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('answers /me with the user, membership and organization, never cached', async () => {
    const response = await me(sentBack(await signIn()));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      user: { id: owner.userId, name: 'Ann Lee', email: 'Ann@Example.com', emailVerified: false },
      membership: { id: owner.membershipId, organizationId: owner.organizationId, role: 'owner' },
      organization: { id: owner.organizationId, name: 'Acme Docs', logoUrl: null },
      // Every action, spelled out per role in the roles tests.
      can: expect.arrayContaining(['team.view']) as unknown,
      topLevel: 'manage',
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('answers /me with emailVerified true once the user is verified', async () => {
    await sql(`update users set verified_at = '2026-05-01T09:00:00Z'`);

    const response = await me(sentBack(await signIn()));

    expect(response.body).toMatchObject({ user: { emailVerified: true } });
  });

  it('uses a plain cookie over http, and reads it back', async () => {
    const setCookie = await signIn();

    expect(setCookie).toMatch(/^paperstack_session=[\w-]{43}; /);
    expect(setCookie.split('; ').slice(1).sort()).toEqual([
      'HttpOnly',
      'Max-Age=1209600',
      'Path=/',
      'SameSite=Lax',
    ]);
    expect((await me(sentBack(setCookie))).status).toBe(200);
  });

  it('uses a __Host- cookie marked Secure over https, and reads it back', async () => {
    const setCookie = await signIn(https);

    expect(setCookie).toMatch(/^__Host-paperstack_session=[\w-]{43}; /);
    expect(setCookie.split('; ').slice(1).sort()).toEqual([
      'HttpOnly',
      'Max-Age=1209600',
      'Path=/',
      'SameSite=Lax',
      'Secure',
    ]);
    expect((await me(sentBack(setCookie), https)).status).toBe(200);
  });

  it('answers 401 not_signed_in to a caller with no cookie', async () => {
    const response = await me();

    expect({ status: response.status, body: response.body }).toEqual(notSignedIn);
    expect(response.cookies).toEqual([]);
  });

  describe('refusing a cookie it was sent, and clearing it', () => {
    async function expectRefusedAndCleared(cookie: string, headers: Record<string, string> = {}) {
      const response = await me(cookie, headers);
      expect({ status: response.status, body: response.body }).toEqual(notSignedIn);
      const name = cookie.split('=')[0] ?? '';
      expect(response.cookies).toEqual([
        expect.stringMatching(new RegExp(`^${name}=;.*(Max-Age=0|Expires=Thu, 01 Jan 1970)`)),
      ]);
    }

    it('refuses a made-up token', async () => {
      await expectRefusedAndCleared('paperstack_session=made-up');
    });

    it('refuses a made-up token over https, clearing the __Host- cookie', async () => {
      await expectRefusedAndCleared('__Host-paperstack_session=made-up', https);
    });

    it('refuses a session whose end has passed', async () => {
      const cookie = sentBack(await signIn());
      await sql(`update sessions set expires_at = '2026-05-04T09:59:59Z'`);

      await expectRefusedAndCleared(cookie);
    });

    it('refuses a session once the clock passes its end', async () => {
      const cookie = sentBack(await signIn());
      // Ends within the hour, so these visits don't extend it.
      await sql(`update sessions set expires_at = '2026-05-04T10:30:00Z'`);
      clock.set(new Date('2026-05-04T10:29:59.000Z'));
      expect((await me(cookie)).status).toBe(200);
      clock.set(new Date('2026-05-04T10:30:00.000Z'));

      await expectRefusedAndCleared(cookie);
    });

    it('refuses a user who no longer has a membership', async () => {
      const cookie = sentBack(await signIn());
      await sql('delete from memberships');

      await expectRefusedAndCleared(cookie);
    });

    it('refuses a session whose membership is deactivated, though its row is still there', async () => {
      const person = await addPerson(database.getConnectionUri(), owner.organizationId, 'admin');
      const cookie = await signInPerson(await api.getUrl(), person);
      await deactivateMembership(database.getConnectionUri(), person.membershipId);

      await expectRefusedAndCleared(cookie);
      expect(await sql(`select count(*)::int as count from sessions`)).toEqual([{ count: 1 }]);
    });
  });

  it('keeps the public endpoints open to a caller who is not signed in', async () => {
    expect((await call('/api/health')).status).toBe(200);
    expect((await call('/api/ready')).status).toBe(200);
    expect((await call('/api/v1/setup')).status).toBe(200);
    const finishSetup = await call('/api/v1/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(finishSetup.body).toMatchObject({ code: 'setup_already_done' });
  });
});
