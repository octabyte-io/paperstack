import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

const signInTime = new Date('2026-05-04T10:00:00.000Z');
const minute = 60 * 1000;
const hour = 60 * minute;
const day = 24 * hour;
const after = (ms: number) => new Date(signInTime.getTime() + ms);

describe('how long a session lives: sign out, extension and its limits', () => {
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
      cookies: response.headers.getSetCookie(),
      text,
      body: (text ? JSON.parse(text) : undefined) as unknown,
    };
  }

  /** Signs the owner in and returns the cookie as the browser sends it back (`name=value`). */
  async function signIn(): Promise<string> {
    const { status, cookies } = await call('/api/v1/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: owner.email, password: owner.password }),
    });
    expect(status).toBe(200);
    return cookies[0]?.split(';')[0] ?? '';
  }

  const me = (cookie?: string) => call('/api/v1/me', { headers: cookie ? { cookie } : {} });
  const signOut = (cookie?: string) =>
    call('/api/v1/session', { method: 'DELETE', headers: cookie ? { cookie } : {} });

  const sessionRows = () =>
    sql(`select created_at, last_seen_at, expires_at from sessions order by created_at`);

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

  const cleared = /^paperstack_session=;.*(Max-Age=0|Expires=Thu, 01 Jan 1970)/;

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
  });

  beforeEach(async () => {
    clock.set(signInTime);
    await sql(emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  describe('DELETE /api/v1/session (sign out)', () => {
    it('answers 204 with no body, deletes the session row and clears the cookie', async () => {
      const cookie = await signIn();

      const response = await signOut(cookie);

      expect(response.status).toBe(204);
      expect(response.text).toBe('');
      expect(response.cookies).toEqual([expect.stringMatching(cleared)]);
      expect(await sessionRows()).toEqual([]);
    });

    it('turns the old cookie away afterwards', async () => {
      const cookie = await signIn();
      await signOut(cookie);

      const response = await me(cookie);

      expect({ status: response.status, body: response.body }).toEqual(notSignedIn);
    });

    it('answers 401 not_signed_in when there is no session to end', async () => {
      const response = await signOut();

      expect({ status: response.status, body: response.body }).toEqual(notSignedIn);
      expect(response.cookies).toEqual([]);
    });
  });

  describe('extending a session while it is used', () => {
    it('writes nothing and re-sends no cookie within the hour', async () => {
      const cookie = await signIn();
      clock.set(after(hour));

      const response = await me(cookie);

      expect(response.status).toBe(200);
      expect(response.cookies).toEqual([]);
      expect(await sessionRows()).toEqual([
        { created_at: signInTime, last_seen_at: signInTime, expires_at: after(14 * day) },
      ]);
    });

    it('extends the session and re-sends the cookie once the last visit is over an hour old', async () => {
      const cookie = await signIn();
      clock.set(after(hour + minute));

      const response = await me(cookie);

      expect(response.status).toBe(200);
      expect(response.cookies).toEqual([
        expect.stringMatching(new RegExp(`^${cookie}; .*Max-Age=${String((14 * day) / 1000)}`)),
      ]);
      expect(await sessionRows()).toEqual([
        {
          created_at: signInTime,
          last_seen_at: after(hour + minute),
          expires_at: after(14 * day + hour + minute),
        },
      ]);
    });

    it('never extends a session past 30 days after sign-in', async () => {
      const cookie = await signIn();
      clock.set(after(13 * day));
      expect((await me(cookie)).status).toBe(200);
      clock.set(after(26 * day));

      const response = await me(cookie);

      expect(response.cookies).toEqual([
        expect.stringMatching(new RegExp(`^${cookie}; .*Max-Age=${String((4 * day) / 1000)}`)),
      ]);
      expect(await sessionRows()).toEqual([
        { created_at: signInTime, last_seen_at: after(26 * day), expires_at: after(30 * day) },
      ]);
      clock.set(after(30 * day));
      const ended = await me(cookie);
      expect({ status: ended.status, body: ended.body }).toEqual(notSignedIn);
    });
  });

  describe('ending a session at its limits', () => {
    it('ends a session unused for 14 days', async () => {
      const cookie = await signIn();
      clock.set(after(20 * day));
      // Last seen 14 days ago less a second: still alive.
      await sql(`update sessions set created_at = '2026-05-10T10:00:01Z',
        last_seen_at = '2026-05-10T10:00:01Z', expires_at = '2026-05-24T10:00:01Z'`);
      expect((await me(cookie)).status).toBe(200);

      // Last seen 14 days ago to the second: ended.
      await sql(`update sessions set created_at = '2026-05-10T10:00:00Z',
        last_seen_at = '2026-05-10T10:00:00Z', expires_at = '2026-05-24T10:00:00Z'`);
      const response = await me(cookie);

      expect({ status: response.status, body: response.body }).toEqual(notSignedIn);
      expect(response.cookies).toEqual([expect.stringMatching(cleared)]);
    });

    it('ends a session 30 days after sign-in, however recently it was used', async () => {
      const cookie = await signIn();
      clock.set(after(40 * day));
      // Signed in 30 days ago less a minute, last seen 2 hours ago.
      await sql(`update sessions set created_at = '2026-05-14T10:01:00Z',
        last_seen_at = '2026-06-13T08:00:00Z', expires_at = '2026-06-13T10:01:00Z'`);

      const extended = await me(cookie);
      expect(extended.status).toBe(200);
      expect(extended.cookies).toEqual([expect.stringMatching(/Max-Age=60(;|$)/)]);
      expect(await sessionRows()).toEqual([
        expect.objectContaining({ expires_at: new Date('2026-06-13T10:01:00Z') }),
      ]);

      clock.set(new Date('2026-06-13T10:01:00Z'));
      const response = await me(cookie);

      expect({ status: response.status, body: response.body }).toEqual(notSignedIn);
      expect(response.cookies).toEqual([expect.stringMatching(cleared)]);
    });
  });
});
