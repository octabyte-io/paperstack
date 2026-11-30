import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, deactivateMembership, signIn, signInAs } from '../testing/users.js';
import { emptyDatabaseSql, recordedEntries } from '../testing/audit.js';

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

describe('POST /api/v1/invites', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let cookie: string;
  const clock = new TestClock();
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    url = await api.getUrl();
  });

  beforeEach(async () => {
    clock.set(new Date('2026-03-01T09:00:00.000Z'));
    await sql(emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
    cookie = await signInAs(url, owner.email, owner.password);
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  async function invite(body: unknown, as = cookie): Promise<Answer> {
    const response = await fetch(`${url}/api/v1/invites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: as },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Answer['body'] };
  }

  async function list(as = cookie): Promise<Answer> {
    const response = await fetch(`${url}/api/v1/invites`, { headers: { cookie: as } });
    return { status: response.status, body: (await response.json()) as Answer['body'] };
  }

  it('saves the invite as a Member when no role is given, pending for 7 days, and lists it', async () => {
    const created = await invite({ email: '  Bo@Example.com ' });

    const expected = {
      id: expect.any(String) as unknown,
      email: 'Bo@Example.com',
      role: 'member',
      status: 'pending',
      invitedBy: { id: owner.userId, name: 'Ann Lee' },
      sentAt: '2026-03-01T09:00:00.000Z',
      expiresAt: '2026-03-08T09:00:00.000Z',
    };
    // This api has no email set up, so the invite is saved without one.
    expect(created).toEqual({
      status: 201,
      body: { ...expected, delivery: { sent: false, reason: 'not_set_up' } },
    });
    expect(await list()).toEqual({
      status: 200,
      body: { items: [{ ...expected, id: created.body.id }], nextCursor: null },
    });
  });

  it('records invite.sent with the email and role, even when no email could go, and nothing for a refused one', async () => {
    const created = await invite({ email: 'Bo@Example.com', role: 'admin' });
    await invite({ email: 'bo@example.com' });

    expect(await recordedEntries(url, cookie)).toEqual([
      {
        activity: 'invite.sent',
        subject: { kind: 'invite', id: created.body.id, name: 'Bo@Example.com' },
        details: { email: 'Bo@Example.com', role: 'admin' },
      },
      // The owner signing in before the test.
      expect.objectContaining({ activity: 'user.signed_in' }),
    ]);
  });

  it('stores only a hash of the link, made by the inviter', async () => {
    await invite({ email: 'bo@example.com' });

    expect(
      await sql(
        `select link_hash ~ '^[0-9a-f]{64}$' as hashed, link_made_by::text = invited_by::text as same from invites`,
      ),
    ).toEqual([{ hashed: true, same: true }]);
  });

  it.each(['ann@example.com', 'ANN@EXAMPLE.COM', 'mo@example.com'])(
    'answers 409 already_on_team for %s, someone already on the team',
    async (email) => {
      await addPerson(database.getConnectionUri(), owner.organizationId, 'member');

      expect(await invite({ email })).toEqual({
        status: 409,
        body: {
          type: 'about:blank',
          title: 'Conflict',
          status: 409,
          code: 'already_on_team',
          detail: 'Already on the team.',
        },
      });
      expect((await list()).body.items).toEqual([]);
    },
  );

  it('answers 409 already_on_team_deactivated for a deactivated person, ignoring case', async () => {
    const mo = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
    await deactivateMembership(database.getConnectionUri(), mo.membershipId);

    expect(await invite({ email: 'MO@example.com' })).toEqual({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'already_on_team_deactivated',
        detail: 'Already on the team but deactivated. Reactivate them instead.',
      },
    });
    expect((await list()).body.items).toEqual([]);
  });

  it('answers 409 already_invited for an email with a pending invite, ignoring case', async () => {
    await invite({ email: 'bo@example.com' });

    expect(await invite({ email: 'BO@example.com' })).toMatchObject({
      status: 409,
      body: { code: 'already_invited', detail: 'Already invited. Use Resend instead.' },
    });
  });

  it('answers 409 already_invited for an email whose invite expired', async () => {
    await invite({ email: 'bo@example.com' });
    clock.set(new Date('2026-03-09T09:00:00.000Z'));

    expect(await invite({ email: 'bo@example.com' })).toMatchObject({
      status: 409,
      body: { code: 'already_invited' },
    });
  });

  it.each([
    ['not an email', { email: 'bo at example' }],
    ['an empty email', { email: '   ' }],
    ['an email over 254 characters', { email: `${'b'.repeat(245)}@example.com` }],
    ['no email', {}],
  ])('answers 400 validation_failed on email for %s', async (_, body) => {
    expect(await invite(body)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'email' }] },
    });
  });

  it.each(['admin', 'member', 'viewer'])(
    'saves the invite with the chosen role %s',
    async (role) => {
      const created = await invite({ email: 'bo@example.com', role });

      expect(created).toMatchObject({ status: 201, body: { role } });
      expect(await list()).toMatchObject({ body: { items: [{ role }] } });
    },
  );

  it.each([
    ['the Owner role', { email: 'bo@example.com', role: 'owner' }],
    ['an unknown role', { email: 'bo@example.com', role: 'boss' }],
  ])('answers 400 validation_failed on role for %s', async (_, body) => {
    expect(await invite(body)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'role' }] },
    });
  });

  it('refuses any other field', async () => {
    expect(await invite({ email: 'bo@example.com', team: 'x' })).toMatchObject({
      status: 400,
      body: { code: 'validation_failed' },
    });
  });

  it('answers a Member 403 not_allowed for creating and listing', async () => {
    const member = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
    const memberCookie = await signIn(url, member);

    expect(await invite({ email: 'bo@example.com' }, memberCookie)).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await list(memberCookie)).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect((await list()).body.items).toEqual([]);
  });
});
