import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { hashPassword, verifyPassword } from '../passwords/password-hash.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, deactivateMembership } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const twoWeeksInSeconds = 14 * 24 * 60 * 60;

describe('POST /api/v1/session', () => {
  let database: TestDatabase;
  let api: INestApplication;
  const clock = new TestClock();
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  async function signIn(body: unknown, headers: Record<string, string> = {}) {
    const response = await fetch(`${await api.getUrl()}/api/v1/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      headers: response.headers,
      body: (await response.json()) as Record<string, unknown>,
    };
  }

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
  });

  beforeEach(async () => {
    await sql(emptyDatabaseSql);
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('signs in: 200 with who and where, a session cookie, and a session row found by the token hash', async () => {
    const signInTime = new Date('2026-05-04T10:00:00.000Z');
    clock.set(signInTime);
    const owner = await addOwner(database.getConnectionUri());

    const response = await signIn(
      { email: owner.email, password: owner.password },
      { 'user-agent': 'Test Browser 1.0', 'x-forwarded-for': '203.0.113.9' },
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      user: { id: owner.userId, name: 'Ann Lee', email: 'Ann@Example.com', emailVerified: false },
      membership: {
        id: owner.membershipId,
        organizationId: owner.organizationId,
        role: 'owner',
      },
      organization: { id: owner.organizationId, name: 'Acme Docs', logoUrl: null },
      // Every action, spelled out per role in the roles tests.
      can: expect.arrayContaining(['team.view']) as unknown,
    });
    expect(response.headers.get('cache-control')).toBe('no-store');

    const [cookie] = response.headers.getSetCookie();
    const token = /^paperstack_session=([^;]+);/.exec(cookie ?? '')?.[1] ?? '';
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie).toContain(`Max-Age=${String(twoWeeksInSeconds)}`);

    expect(
      await sql(
        `select token_hash, user_id::text, created_at, last_seen_at, expires_at, user_agent, ip from sessions`,
      ),
    ).toEqual([
      {
        token_hash: sha256(token),
        user_id: owner.userId,
        created_at: signInTime,
        last_seen_at: signInTime,
        expires_at: new Date('2026-05-18T10:00:00.000Z'),
        user_agent: 'Test Browser 1.0',
        ip: '203.0.113.9',
      },
    ]);
    expect(await sql(`select last_signed_in_at from users`)).toEqual([
      { last_signed_in_at: signInTime },
    ]);
  });

  describe('refusing', () => {
    const refusal = {
      status: 401,
      body: {
        type: 'about:blank',
        title: 'Unauthorized',
        status: 401,
        code: 'invalid_credentials',
        detail: 'Email or password is incorrect.',
      },
    };

    async function refused(change: string, body: { email?: string; password?: string } = {}) {
      const owner = await addOwner(database.getConnectionUri());
      if (change) await sql(change);
      const response = await signIn({ email: owner.email, password: owner.password, ...body });
      expect({ status: response.status, body: response.body }).toEqual(refusal);
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(await sql(`select count(*)::int as count from sessions`)).toEqual([{ count: 0 }]);
    }

    it('answers an unknown email with the one failure answer', async () => {
      await refused('', { email: 'bo@example.com' });
    });

    it('answers a wrong password with the one failure answer', async () => {
      await refused('', { password: 'correct horse battery stapler' });
    });

    it('answers a user with no password yet with the one failure answer', async () => {
      await refused('update users set password_hash = null');
    });

    it('answers a user with no membership with the one failure answer', async () => {
      await refused('delete from memberships');
    });

    describe('a deactivated membership', () => {
      async function deactivated() {
        const { organizationId } = await addOwner(database.getConnectionUri());
        const person = await addPerson(database.getConnectionUri(), organizationId, 'admin');
        await deactivateMembership(database.getConnectionUri(), person.membershipId);
        return person;
      }

      it('answers a wrong password with the one failure answer', async () => {
        const person = await deactivated();
        const response = await signIn({ email: person.email, password: 'not the password' });
        expect({ status: response.status, body: response.body }).toEqual(refusal);
      });

      it('answers the right password with 403 membership_deactivated and starts no session', async () => {
        const person = await deactivated();
        const response = await signIn({ email: person.email, password: person.password });
        expect({ status: response.status, body: response.body }).toEqual({
          status: 403,
          body: {
            type: 'about:blank',
            title: 'Forbidden',
            status: 403,
            code: 'membership_deactivated',
            detail: "You've been deactivated on this team. Ask the owner or an admin.",
          },
        });
        expect(response.headers.getSetCookie()).toEqual([]);
        expect(await sql(`select count(*)::int as count from sessions`)).toEqual([{ count: 0 }]);
        expect(
          await sql(`select last_signed_in_at from users where email = '${person.email}'`),
        ).toEqual([{ last_signed_in_at: null }]);
      });
    });
  });

  it('answers 400 for missing or empty fields', async () => {
    expect((await signIn({ email: '  ' })).body).toMatchObject({
      status: 400,
      code: 'validation_failed',
      errors: [
        { field: 'email', message: 'Required.' },
        { field: 'password', message: 'Required.' },
      ],
    });
    expect((await signIn({ email: 'ann@example.com', password: '' })).body).toMatchObject({
      errors: [{ field: 'password', message: 'Required.' }],
    });
  });

  it('answers 400 for absurd lengths and unknown fields, but not for the password rulebook', async () => {
    const response = await signIn({
      email: `${'a'.repeat(249)}@x.com`,
      password: 'x'.repeat(1025),
      rememberMe: true,
    });
    expect(response.body).toMatchObject({ status: 400, code: 'validation_failed' });
    expect(response.body.errors).toEqual(
      expect.arrayContaining([
        { field: 'email', message: 'Must be at most 254 characters.' },
        { field: 'password', message: 'Must be at most 1024 characters.' },
        { field: 'rememberMe', message: 'Unknown field.' },
      ]),
    );
    expect(response.body.errors).toHaveLength(3);
    // Short and common, so setup would refuse it; sign-in only checks it against the hash.
    expect((await signIn({ email: 'ann@example.com', password: 'qwerty' })).status).toBe(401);
  });

  it('keeps the visitor address web handed over, the last one listed, never one before it', async () => {
    const owner = await addOwner(database.getConnectionUri());
    await signIn(
      { email: owner.email, password: owner.password },
      { 'x-forwarded-for': '203.0.113.9, 192.168.1.20' },
    );
    expect(await sql(`select ip from sessions`)).toEqual([{ ip: '192.168.1.20' }]);
  });

  it('trims the email and matches it whatever its case', async () => {
    const owner = await addOwner(database.getConnectionUri());
    const response = await signIn({ email: '  aNN@exAMPLE.com ', password: owner.password });
    expect(response.status).toBe(200);
  });

  it('signs in with an NFKC-different form of the password', async () => {
    // Setup stored the NFKC form, "office party 2026"; this is typed with the ﬃ ligature.
    await addOwner(database.getConnectionUri(), 'office party 2026');
    const response = await signIn({ email: 'ann@example.com', password: 'o\uFB03ce party 2026' });
    expect(response.status).toBe(200);
  });

  it('makes a brand-new session at sign-in, deleting the one the browser presented', async () => {
    const owner = await addOwner(database.getConnectionUri());
    const credentials = { email: owner.email, password: owner.password };
    const first = await signIn(credentials);
    const oldCookie = first.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const oldToken = oldCookie.split('=')[1] ?? '';

    const second = await signIn(credentials, { cookie: oldCookie });

    expect(second.status).toBe(200);
    const newToken = /^paperstack_session=([^;]+);/.exec(second.headers.getSetCookie()[0] ?? '');
    expect(newToken?.[1]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newToken?.[1]).not.toBe(oldToken);
    expect(await sql(`select token_hash from sessions`)).toEqual([
      { token_hash: sha256(newToken?.[1] ?? '') },
    ]);
  });

  it('upgrades a password hash made with weaker settings when its owner signs in', async () => {
    const owner = await addOwner(database.getConnectionUri());
    const weaker = await hashPassword(owner.password, {
      memory: 8192,
      passes: 1,
      parallelism: 1,
    });
    await sql(`update users set password_hash = '${weaker}'`);

    expect((await signIn({ email: owner.email, password: owner.password })).status).toBe(200);

    const [stored] = await sql(`select password_hash from users`);
    const upgraded = String(stored?.password_hash);
    expect(upgraded).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(upgraded, owner.password)).toBe(true);
  });

  it('leaves a password hash made with current settings as it is', async () => {
    const owner = await addOwner(database.getConnectionUri());
    const [before] = await sql(`select password_hash from users`);

    expect((await signIn({ email: owner.email, password: owner.password })).status).toBe(200);

    expect(await sql(`select password_hash from users`)).toEqual([before]);
  });

  it("deletes a user's sessions along with the user", async () => {
    const owner = await addOwner(database.getConnectionUri());
    await signIn({ email: owner.email, password: owner.password });
    await sql('delete from memberships');
    await sql('delete from users');
    expect(await sql(`select count(*)::int as count from sessions`)).toEqual([{ count: 0 }]);
  });
});
