import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { copyInviteLink, inviteLinkDead, inviteSomeone } from '../testing/invites.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, deactivateMembership, signInAs } from '../testing/users.js';
import { emptyDatabaseSql, readAuditLog } from '../testing/audit.js';

const choice = { name: '  Bo Park ', password: 'paper boats float well' };
const firefoxOnLinux = 'Mozilla/5.0 (X11; Linux x86_64; rv:142.0) Gecko/20100101 Firefox/142.0';

describe('POST /api/v1/invites/accept', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let ownerCookie: string;
  let token: string;
  let inviteId: string;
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
    ownerCookie = await signInAs(url, owner.email, owner.password);
    ({ id: inviteId, token } = await inviteSomeone(url, ownerCookie, 'Bo@Example.com'));
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  async function accept(body: Record<string, unknown>, cookie?: string) {
    const response = await fetch(`${url}/api/v1/invites/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
      body: JSON.stringify({ token, ...body }),
    });
    return {
      status: response.status,
      cookie: response.headers.getSetCookie()[0]?.split(';')[0],
      body: (await response.json()) as Record<string, unknown>,
    };
  }

  const me = async (cookie: string | undefined) => {
    const response = await fetch(`${url}/api/v1/me`, { headers: { cookie: cookie ?? '' } });
    return { status: response.status, body: await response.json() };
  };

  it('makes a verified user and a Member membership, deletes the invite, and signs them in', async () => {
    const answer = await accept(choice);

    const expected = {
      user: {
        id: expect.any(String) as unknown,
        name: 'Bo Park',
        email: 'Bo@Example.com',
        emailVerified: true,
      },
      membership: {
        id: expect.any(String) as unknown,
        organizationId: owner.organizationId,
        role: 'member',
      },
      organization: { id: owner.organizationId, name: 'Acme Docs', logoUrl: null },
      can: [
        'documents.view',
        'documents.download',
        'documents.upload',
        'documents.edit',
        'documents.delete',
        'documents.manageAccess',
        'folders.manage',
        'folders.manageAccess',
        'tags.create',
      ],
    };
    expect(answer).toEqual({
      status: 200,
      cookie: expect.stringMatching(/^paperstack_session=[\w-]{43}$/) as unknown,
      body: expected,
    });
    // /me also says their level at the top: the Default level, Delete.
    expect(await me(answer.cookie)).toEqual({
      status: 200,
      body: { ...answer.body, topLevel: 'delete' },
    });
    expect(await sql('select count(*)::int as count from invites')).toEqual([{ count: 0 }]);
  });

  it('records invite.accepted by the new person, with the IP and browser of the request', async () => {
    // The test stands in for web, the one hop the api believes: it hands over the visitor's IP.
    const response = await fetch(`${url}/api/v1/invites/accept`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.7',
        'user-agent': firefoxOnLinux,
      },
      body: JSON.stringify({ token, ...choice }),
    });
    const { user } = (await response.json()) as { user: { id: string } };

    const [entry] = await readAuditLog(url, ownerCookie);

    expect(entry).toMatchObject({
      activity: 'invite.accepted',
      doer: { kind: 'person', userId: user.id, name: 'Bo Park', email: 'Bo@Example.com' },
      subject: { kind: 'invite', id: inviteId, name: 'Bo@Example.com' },
      details: { email: 'Bo@Example.com', role: 'member' },
      ip: '203.0.113.7',
      userAgent: firefoxOnLinux,
      browser: 'Firefox',
      os: 'Linux',
    });
  });

  it('records nothing when the link is dead', async () => {
    await accept(choice);
    const before = await readAuditLog(url, ownerCookie);

    expect(await accept(choice)).toMatchObject({ status: 404 });
    expect(await readAuditLog(url, ownerCookie)).toEqual(before);
  });

  it('lets the new teammate list the organization’s documents', async () => {
    const { cookie } = await accept(choice);
    const response = await fetch(`${url}/api/v1/documents`, { headers: { cookie: cookie ?? '' } });

    expect(response.status).toBe(200);
  });

  it('lets the new teammate sign in later with the chosen password', async () => {
    await accept(choice);

    expect(await signInAs(url, 'bo@example.com', choice.password)).toMatch(/^paperstack_session=/);
  });

  it('ends the session the browser already had (the owner testing their own link)', async () => {
    const answer = await accept(choice, ownerCookie);

    expect(answer.status).toBe(200);
    expect((await me(ownerCookie)).status).toBe(401);
  });

  it('works once: a second use of the link is dead', async () => {
    await accept(choice);

    expect(await accept({ ...choice, name: 'Someone Else' })).toMatchObject({
      status: 404,
      body: inviteLinkDead,
    });
  });

  it('leaves one winner when two accepts race on one link', async () => {
    const answers = await Promise.all([accept(choice), accept(choice)]);

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 404]);
    expect(answers.find(({ status }) => status === 404)?.body).toEqual(inviteLinkDead);
  });

  it('refuses a link replaced by Copy invite link', async () => {
    const { id } = (await sql('select id from invites'))[0] as { id: string };
    await copyInviteLink(url, ownerCookie, id);

    expect(await accept(choice)).toMatchObject({ status: 404, body: inviteLinkDead });
  });

  it('answers invite_link_dead once the link is 7 days old, and keeps the invite', async () => {
    clock.set(new Date('2026-03-08T09:00:00.000Z'));

    expect(await accept(choice)).toMatchObject({ status: 404, body: inviteLinkDead });
    expect(await sql('select count(*)::int as count from invites')).toEqual([{ count: 1 }]);
  });

  it('answers invite_link_dead for a made-up token', async () => {
    expect(await accept({ ...choice, token: 'made-up' })).toMatchObject({
      status: 404,
      body: inviteLinkDead,
    });
  });

  it.each([
    ['too short', 'short one', 'Must be at least 12 characters.'],
    ['too common', 'password1234', 'Too common. Choose something harder to guess.'],
    ['the email', 'BO@example.COM', 'Must not be the same as the email.'],
  ])(
    'refuses a password that is %s, on the password field, and keeps the link',
    async (_, password, message) => {
      expect(await accept({ ...choice, password })).toMatchObject({
        status: 400,
        body: { code: 'validation_failed', errors: [{ field: 'password', message }] },
      });
      expect((await accept(choice)).status).toBe(200);
    },
  );

  it('lists every bad field at once', async () => {
    const answer = await accept({ name: '   ', password: 'short' });

    expect(answer.status).toBe(400);
    expect((answer.body.errors as { field: string }[]).map(({ field }) => field)).toEqual([
      'name',
      'password',
    ]);
  });

  it('answers 409 already_on_team when that email became a user meanwhile, and keeps the link', async () => {
    await addPerson(database.getConnectionUri(), owner.organizationId, 'member', {
      email: 'bo@EXAMPLE.com',
    });

    expect(await accept(choice)).toMatchObject({
      status: 409,
      body: { code: 'already_on_team', detail: 'Already on the team.' },
    });
    expect(await sql('select count(*)::int as count from invites')).toEqual([{ count: 1 }]);
  });

  it('keeps an invite valid and "Invited by" its sender after the sender is deactivated', async () => {
    const admin = await addPerson(database.getConnectionUri(), owner.organizationId, 'admin', {
      name: 'Cy Ray',
      email: 'cy@example.com',
    });
    const sent = await inviteSomeone(
      url,
      await signInAs(url, admin.email, admin.password),
      'kim@example.com',
    );
    await deactivateMembership(database.getConnectionUri(), admin.membershipId);

    const listed = await fetch(`${url}/api/v1/invites`, { headers: { cookie: ownerCookie } });
    expect(await listed.json()).toMatchObject({
      items: [
        {
          email: 'kim@example.com',
          status: 'pending',
          invitedBy: { id: admin.userId, name: 'Cy Ray' },
        },
        { email: 'Bo@Example.com' },
      ],
    });
    token = sent.token;
    expect(await accept(choice)).toMatchObject({ status: 200 });
  });

  it('answers 409 already_on_team_deactivated when that email is a deactivated person, and keeps the link', async () => {
    const bo = await addPerson(database.getConnectionUri(), owner.organizationId, 'member', {
      email: 'bo@EXAMPLE.com',
    });
    await deactivateMembership(database.getConnectionUri(), bo.membershipId);

    expect(await accept(choice)).toMatchObject({
      status: 409,
      body: {
        code: 'already_on_team_deactivated',
        detail: 'Already on the team but deactivated. Reactivate them instead.',
      },
    });
    expect(await sql('select count(*)::int as count from invites')).toEqual([{ count: 1 }]);
  });
});
