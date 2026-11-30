import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Database } from '../database/database.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { addOwner } from '../testing/users.js';
import { SessionsService } from './sessions.service.js';
import { emptyDatabaseSql } from '../testing/audit.js';

describe('signing out other browsers', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let otherUserId: string;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  async function call(path: string, init: RequestInit = {}) {
    const response = await fetch(`${await api.getUrl()}${path}`, init);
    const text = await response.text();
    return {
      status: response.status,
      cookies: response.headers.getSetCookie(),
      body: (text ? JSON.parse(text) : undefined) as unknown,
    };
  }

  /** A browser signed in as `email`, named by its user agent so the test can find its session. */
  async function signIn(browser: string, email = owner.email) {
    const { status, cookies } = await call('/api/v1/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': browser },
      body: JSON.stringify({ email, password: owner.password }),
    });
    expect(status).toBe(200);
    const cookie = (cookies[0] ?? '').split(';')[0] ?? '';
    const [row] = await sql(`select id::text from sessions where user_agent = '${browser}'`);
    return { cookie, id: String(row?.id) };
  }

  const isSignedIn = async (browser: { cookie: string }) =>
    (await call('/api/v1/me', { headers: { cookie: browser.cookie } })).status === 200;

  const endOne = (browser: { cookie: string }, id: string, headers: Record<string, string> = {}) =>
    call(`/api/v1/sessions/${id}`, {
      method: 'DELETE',
      headers: { cookie: browser.cookie, ...headers },
    });

  const endOthers = (browser: { cookie: string }, headers: Record<string, string> = {}) =>
    call('/api/v1/sessions', { method: 'DELETE', headers: { cookie: browser.cookie, ...headers } });

  const sessionNotFound = {
    status: 404,
    body: {
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      code: 'session_not_found',
      detail: 'No such session.',
    },
  };

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    api = await startApi(testApiEnv(database.getConnectionUri()), { createApp: swapProviders() });
  });

  beforeEach(async () => {
    await sql(emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
    const [other] = await sql(
      `insert into users (name, email, password_hash)
       select 'Bo Chen', 'bo@example.com', password_hash from users returning id::text`,
    );
    otherUserId = String(other?.id);
    await sql(
      `insert into memberships (organization_id, user_id, role)
       values ('${owner.organizationId}', '${otherUserId}', 'member')`,
    );
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  describe('DELETE /api/v1/sessions/{id}', () => {
    it('ends that browser with 204 and keeps the asking one signed in', async () => {
      const here = await signIn('browser-here');
      const there = await signIn('browser-there');

      const response = await endOne(here, there.id);

      expect(response).toEqual({ status: 204, cookies: [], body: undefined });
      expect(await call('/api/v1/me', { headers: { cookie: there.cookie } })).toMatchObject({
        status: 401,
        body: { code: 'not_signed_in' },
      });
      expect(await isSignedIn(here)).toBe(true);
    });

    it("answers 404 session_not_found for someone else's, unknown, ended and malformed ids", async () => {
      const here = await signIn('browser-here');
      const theirs = await signIn('browser-theirs', 'bo@example.com');
      const ended = await signIn('browser-ended');
      await endOne(here, ended.id);

      for (const id of [
        theirs.id,
        '019a0000-0000-7000-8000-000000000000',
        ended.id,
        'not-a-uuid',
      ]) {
        expect(await endOne(here, id)).toMatchObject(sessionNotFound);
      }
      expect(await isSignedIn(theirs)).toBe(true);
    });

    it('answers 404 for an expired session', async () => {
      const here = await signIn('browser-here');
      const expired = await signIn('browser-expired');
      await sql(
        `update sessions set expires_at = now() - interval '1 second' where id = '${expired.id}'`,
      );

      expect(await endOne(here, expired.id)).toMatchObject(sessionNotFound);
    });

    it('answers 409 session_is_current for the asking session, and keeps its cookie', async () => {
      const here = await signIn('browser-here');

      const response = await endOne(here, here.id);

      expect(response).toEqual({
        status: 409,
        cookies: [],
        body: {
          type: 'about:blank',
          title: 'Conflict',
          status: 409,
          code: 'session_is_current',
          detail: "Use sign out to end this browser's session.",
        },
      });
      expect(await isSignedIn(here)).toBe(true);
    });
  });

  describe('DELETE /api/v1/sessions', () => {
    it("ends every other browser of the caller with 204, and nobody else's", async () => {
      const here = await signIn('browser-here');
      const second = await signIn('browser-second');
      const third = await signIn('browser-third');
      const theirs = await signIn('browser-theirs', 'bo@example.com');

      const response = await endOthers(here);

      expect(response).toEqual({ status: 204, cookies: [], body: undefined });
      expect(await isSignedIn(second)).toBe(false);
      expect(await isSignedIn(third)).toBe(false);
      expect(await isSignedIn(here)).toBe(true);
      expect(await isSignedIn(theirs)).toBe(true);
    });
  });

  describe.each([
    [
      'DELETE /api/v1/sessions/{id}',
      (b: { cookie: string }, h?: Record<string, string>) =>
        endOne(b, '019a0000-0000-7000-8000-000000000000', h),
    ],
    ['DELETE /api/v1/sessions', endOthers],
  ])('%s', (_, send) => {
    it('refuses a cross-site request with 403 csrf_rejected', async () => {
      const here = await signIn('browser-here');

      expect(await send(here, { 'sec-fetch-site': 'cross-site' })).toMatchObject({
        status: 403,
        body: { code: 'csrf_rejected' },
      });
    });

    it('refuses a caller who is not signed in with 401', async () => {
      expect(await send({ cookie: '' })).toMatchObject({
        status: 401,
        body: { code: 'not_signed_in' },
      });
    });
  });

  describe('endUserSessions', () => {
    const service = () => api.get(SessionsService);

    it('ends all of the user’s sessions but the one kept, counting them, and leaves others alone', async () => {
      const kept = await signIn('browser-kept');
      const second = await signIn('browser-second');
      const third = await signIn('browser-third');
      const theirs = await signIn('browser-theirs', 'bo@example.com');

      expect(await service().endUserSessions(owner.userId, { except: kept.id })).toBe(2);

      expect(await isSignedIn(kept)).toBe(true);
      expect(await isSignedIn(second)).toBe(false);
      expect(await isSignedIn(third)).toBe(false);
      expect(await isSignedIn(theirs)).toBe(true);
    });

    it('ends every session of the user when none is kept', async () => {
      const first = await signIn('browser-first');
      const second = await signIn('browser-second');

      expect(await service().endUserSessions(owner.userId)).toBe(2);

      expect(await isSignedIn(first)).toBe(false);
      expect(await isSignedIn(second)).toBe(false);
    });

    it('counts only live sessions as ended, not expired ones', async () => {
      const live = await signIn('browser-live');
      const expired = await signIn('browser-expired');
      await sql(
        `update sessions set expires_at = now() - interval '1 second' where id = '${expired.id}'`,
      );

      expect(await service().endUserSessions(owner.userId)).toBe(1);

      expect(await isSignedIn(live)).toBe(false);
    });

    it("rolls back with the caller's failed transaction", async () => {
      const browser = await signIn('browser-first');

      await expect(
        api.get(Database).db.transaction(async (tx) => {
          expect(await service().endUserSessions(owner.userId, { tx })).toBe(1);
          throw new Error('the caller failed');
        }),
      ).rejects.toThrow('the caller failed');

      expect(await isSignedIn(browser)).toBe(true);
    });
  });
});
