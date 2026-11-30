import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { copyInviteLink, inviteLinkDead } from '../testing/invites.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { readAuditLog } from '../testing/audit.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, signIn, signInAs } from '../testing/users.js';

const publicUrl = 'https://docs.example.com';
const fromAddress = 'paperstack@example.com';
const replacesLine = 'This replaces any earlier invite email. Older links no longer work.';

/** The real api with email set by `env`, on `clock`, with Ann Lee (owner of Acme Docs) signed in. */
async function startResendApi(databaseUrl: string, env: NodeJS.ProcessEnv, clock: TestClock) {
  const api: INestApplication = await startApi(testApiEnv(databaseUrl, env), {
    createApp: swapProviders({ provide: Clock, useValue: clock }),
  });
  const url = await api.getUrl();
  const owner = await signInAs(url, 'Ann@Example.com', 'correct horse battery staple');

  async function call(method: string, path: string, body?: unknown, cookie = owner) {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  return {
    url,
    owner,
    invite: async (email: string) =>
      String((await call('POST', '/api/v1/invites', { email })).body.id),
    resend: (id: string, cookie = owner) =>
      call('POST', `/api/v1/invites/${id}/resend`, undefined, cookie),
    copyLink: (id: string) => copyInviteLink(url, owner, id),
    list: () => call('GET', '/api/v1/invites'),
    lookUp: (token: string) => call('POST', '/api/v1/invites/lookup', { token }),
    stop: () => api.close(),
  };
}

/** The live token in an invite email's text. */
const tokenIn = (text: string | undefined) => /\/invite#([\w-]{43})\n/.exec(text ?? '')?.[1] ?? '';

describe('POST /api/v1/invites/:id/resend', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let api: Awaited<ReturnType<typeof startResendApi>>;
  let organizationId: string;
  const clock = new TestClock();
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    [database, mailpit] = await Promise.all([startTestDatabase(), startTestMailpit()]);
    await migrateDatabase(database.getConnectionUri());
    ({ organizationId } = await addOwner(database.getConnectionUri()));
    clock.set(new Date('2026-03-01T09:05:00.000Z'));
    api = await startResendApi(
      database.getConnectionUri(),
      {
        SMTP_HOST: mailpit.smtp.host,
        SMTP_PORT: String(mailpit.smtp.port),
        SMTP_SECURITY: 'none',
        SMTP_FROM_ADDRESS: fromAddress,
        PUBLIC_URL: publicUrl,
      },
      clock,
    );
  });

  afterAll(async () => {
    await api.stop();
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  beforeEach(async () => {
    clock.set(new Date('2026-03-01T09:05:00.000Z'));
    await sql('truncate invites');
    await mailpit.clear();
  });

  it('emails a new link with the "replaces" line, naming whoever pressed Resend, and kills the old link', async () => {
    const id = await api.invite('Bo@example.com');
    const oldToken = tokenIn((await mailpit.latestTo('Bo@example.com'))?.Text);
    await mailpit.clear();
    const admin = await addPerson(database.getConnectionUri(), organizationId, 'admin', {
      name: 'Kim Park',
      email: 'kim@example.com',
    });
    clock.set(new Date('2026-03-03T10:00:00.000Z'));

    const resent = await api.resend(id, await signIn(api.url, admin));

    expect(resent).toEqual({
      status: 200,
      body: {
        id,
        email: 'Bo@example.com',
        role: 'member',
        status: 'pending',
        invitedBy: { id: expect.any(String) as unknown, name: 'Ann Lee' },
        sentAt: '2026-03-03T10:00:00.000Z',
        expiresAt: '2026-03-10T10:00:00.000Z',
      },
    });
    const email = await mailpit.latestTo('Bo@example.com');
    expect(email?.From).toEqual({ Name: 'Acme Docs', Address: fromAddress });
    expect(email?.ReplyTo.map(({ Address }) => Address)).toEqual(['kim@example.com']);
    expect(email?.Subject).toBe('Kim Park invited you to join Acme Docs on PaperStack');
    const newToken = tokenIn(email?.Text);
    expect(email?.Text).toContain(
      [
        'Kim Park (kim@example.com) invited you to join Acme Docs on PaperStack, where the team keeps its documents.',
        '',
        'Choose your name and password to get started. This link works once and expires on 10 March 2026, 10:00 UTC (7 days from now).',
        '',
        'Not expecting this? You can ignore this email. Nothing is created unless you accept.',
        '',
        replacesLine,
        '',
        'Accept invite:',
        `${publicUrl}/invite#${newToken}`,
      ].join('\n'),
    );
    expect(email?.HTML).toContain(replacesLine);
    expect(await api.lookUp(oldToken)).toEqual({ status: 404, body: inviteLinkDead });
    expect(await api.lookUp(newToken)).toEqual({
      status: 200,
      body: { organizationName: 'Acme Docs', email: 'Bo@example.com', inviterName: 'Kim Park' },
    });
  });

  it('records invite.resent by whoever pressed Resend, with the email and role', async () => {
    const id = await api.invite('bo@example.com');
    const admin = await addPerson(database.getConnectionUri(), organizationId, 'admin', {
      name: 'Lu Chen',
      email: 'lu@example.com',
    });

    await api.resend(id, await signIn(api.url, admin));

    // Earlier tests' entries stay in this log, some of them later on the clock.
    const entry = (await readAuditLog(api.url, api.owner)).find(
      ({ activity, subject }) => activity === 'invite.resent' && subject.id === id,
    );
    expect(entry).toMatchObject({
      activity: 'invite.resent',
      doer: { kind: 'person', userId: admin.userId, name: 'Lu Chen' },
      subject: { kind: 'invite', id, name: 'bo@example.com' },
      details: { email: 'bo@example.com', role: 'member' },
    });
  });

  it('revives an expired invite: it lists as pending again and its new link works', async () => {
    const id = await api.invite('bo@example.com');
    clock.set(new Date('2026-03-08T09:05:00.000Z'));
    expect(await api.list()).toMatchObject({ body: { items: [{ status: 'expired' }] } });
    await mailpit.clear();

    expect(await api.resend(id)).toMatchObject({ status: 200, body: { status: 'pending' } });

    expect(await api.list()).toMatchObject({
      body: { items: [{ id, status: 'pending', expiresAt: '2026-03-15T09:05:00.000Z' }] },
    });
    const token = tokenIn((await mailpit.latestTo('bo@example.com'))?.Text);
    expect(await api.lookUp(token)).toMatchObject({ status: 200 });
  });

  it.each([
    ['an unknown id', '01890000-0000-7000-8000-000000000000'],
    ['a malformed id', 'not-an-id'],
  ])('answers 404 invite_not_found for %s', async (_, id) => {
    expect(await api.resend(id)).toEqual({
      status: 404,
      body: {
        type: 'about:blank',
        title: 'Not Found',
        status: 404,
        code: 'invite_not_found',
        detail: 'This invite does not exist any more.',
      },
    });
  });

  it("answers 404 invite_not_found for another organization's invite, sending nothing", async () => {
    const id = await api.invite('bo@example.com');
    await mailpit.clear();
    await sql(`with organization as (insert into organizations (name) values ('Other Co') returning id)
      update invites set organization_id = organization.id from organization`);

    expect(await api.resend(id)).toMatchObject({ status: 404, body: { code: 'invite_not_found' } });
    expect(await mailpit.latestTo('bo@example.com')).toBeUndefined();
  });

  it('answers a Member 403 not_allowed, sending nothing', async () => {
    const id = await api.invite('bo@example.com');
    await mailpit.clear();
    const member = await addPerson(database.getConnectionUri(), organizationId, 'member', {
      email: 'mo@example.com',
    });

    expect(await api.resend(id, await signIn(api.url, member))).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await mailpit.latestTo('bo@example.com')).toBeUndefined();
  });
});

describe('resending an invite when its email cannot be sent', () => {
  let database: TestDatabase;
  const clock = new TestClock();

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    await addOwner(database.getConnectionUri());
  });

  afterAll(async () => {
    await database.stop();
  });

  it.each([
    ['email is not set up', {}, 409, 'email_not_set_up'],
    [
      'the mail server is unreachable',
      {
        // Port 9 (discard) on this machine: nothing listens there.
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: '9',
        SMTP_SECURITY: 'none',
        SMTP_FROM_ADDRESS: fromAddress,
        PUBLIC_URL: publicUrl,
      },
      502,
      'email_send_failed',
    ],
  ] as const)('refuses when %s, and the old link keeps working', async (_, env, status, code) => {
    clock.set(new Date('2026-03-01T09:05:00.000Z'));
    await queryTestDatabase(database.getConnectionUri(), 'truncate invites');
    const api = await startResendApi(database.getConnectionUri(), env, clock);
    try {
      const id = await api.invite('bo@example.com');
      const token = await api.copyLink(id);
      clock.set(new Date('2026-03-03T09:05:00.000Z'));

      expect(await api.resend(id)).toMatchObject({ status, body: { status, code } });

      expect(await api.lookUp(token)).toMatchObject({ status: 200 });
      expect(await api.list()).toMatchObject({
        body: {
          items: [
            { id, sentAt: '2026-03-01T09:05:00.000Z', expiresAt: '2026-03-08T09:05:00.000Z' },
          ],
        },
      });
      const [newest] = await readAuditLog(api.url, api.owner);
      expect(newest).toMatchObject({ activity: 'invite.link_made', subject: { id } });
    } finally {
      await api.stop();
    }
  });
});
