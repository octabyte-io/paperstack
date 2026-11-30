import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, signInAs } from '../testing/users.js';

const publicUrl = 'https://docs.example.com';
const fromAddress = 'paperstack@example.com';

/** The real api with email set by `env` and Ann Lee (owner of Acme Docs) signed in. */
async function startInviteApi(databaseUrl: string, env: NodeJS.ProcessEnv) {
  const logger = new RecordingLogger();
  const clock = new TestClock();
  clock.set(new Date('2026-03-01T09:05:00.000Z'));
  const api: INestApplication = await startApi(testApiEnv(databaseUrl, env), {
    logger,
    createApp: swapProviders({ provide: Clock, useValue: clock }),
  });
  const url = await api.getUrl();
  const cookie = await signInAs(url, 'Ann@Example.com', 'correct horse battery staple');

  async function call(method: string, path: string, body?: unknown) {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  return {
    logger,
    invite: (email: string) => call('POST', '/api/v1/invites', { email }),
    list: () => call('GET', '/api/v1/invites'),
    lookUp: (token: string) => call('POST', '/api/v1/invites/lookup', { token }),
    stop: () => api.close(),
  };
}

describe('the invite email', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let api: Awaited<ReturnType<typeof startInviteApi>>;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    [database, mailpit] = await Promise.all([startTestDatabase(), startTestMailpit()]);
    await migrateDatabase(database.getConnectionUri());
    await addOwner(database.getConnectionUri());
    api = await startInviteApi(database.getConnectionUri(), {
      SMTP_HOST: mailpit.smtp.host,
      SMTP_PORT: String(mailpit.smtp.port),
      SMTP_SECURITY: 'none',
      SMTP_FROM_ADDRESS: fromAddress,
      PUBLIC_URL: publicUrl,
    });
  });

  afterAll(async () => {
    await api.stop();
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  beforeEach(async () => {
    await sql('truncate invites');
    await mailpit.clear();
    api.logger.entries.length = 0;
  });

  it('emails the invite from the organization, replying to the inviter, and says it was sent', async () => {
    const created = await api.invite('Bo@example.com');

    expect(created).toMatchObject({
      status: 201,
      body: { email: 'Bo@example.com', delivery: { sent: true } },
    });
    const email = await mailpit.latestTo('Bo@example.com');
    expect(email?.To.map(({ Address }) => Address)).toEqual(['Bo@example.com']);
    expect(email?.From).toEqual({ Name: 'Acme Docs', Address: fromAddress });
    // The mail library writes the domain in lower case.
    expect(email?.ReplyTo.map(({ Address }) => Address)).toEqual(['Ann@example.com']);
    expect(email?.Subject).toBe('Ann Lee invited you to join Acme Docs on PaperStack');
    const link = /https:\/\/docs\.example\.com\/invite#([\w-]{43})\n/.exec(email?.Text ?? '');
    expect(email?.Text).toBe(
      [
        'Acme Docs',
        '',
        'Join Acme Docs on PaperStack',
        '',
        'Ann Lee (Ann@Example.com) invited you to join Acme Docs on PaperStack, where the team keeps its documents.',
        '',
        'Choose your name and password to get started. This link works once and expires on 8 March 2026, 09:05 UTC (7 days from now).',
        '',
        'Not expecting this? You can ignore this email. Nothing is created unless you accept.',
        '',
        'Accept invite:',
        `${publicUrl}/invite#${link?.[1] ?? 'no token'}`,
        '',
        '--',
        'Sent by PaperStack for Acme Docs.',
        publicUrl,
        '',
      ].join('\n'),
    );
    expect(email?.HTML).toContain(`<a href="${publicUrl}/invite#${link?.[1] ?? ''}"`);
    expect(email?.HTML).toContain('>Accept invite</a>');
    expect(await api.lookUp(link?.[1] ?? '')).toEqual({
      status: 200,
      body: { organizationName: 'Acme Docs', email: 'Bo@example.com', inviterName: 'Ann Lee' },
    });
  });

  it('never names the role', async () => {
    await api.invite('bo@example.com');

    const email = await mailpit.latestTo('bo@example.com');
    expect(email?.Text).not.toMatch(/member/i);
  });

  it('logs one line for the send, without the address, the body or the token', async () => {
    await api.invite('bo@example.com');

    const email = await mailpit.latestTo('bo@example.com');
    const token = /invite#([\w-]+)/.exec(email?.Text ?? '')?.[1] ?? 'no token';
    const lines = api.logger.entries.filter((entry) => entry.message.startsWith('Email invite'));
    expect(lines).toEqual([{ level: 'log', message: 'Email invite to an unknown address: sent' }]);
    const log = api.logger.entries.map((entry) => entry.message).join('\n');
    expect(log).not.toContain(token);
    expect(log).not.toContain('bo@example.com');
    expect(log).not.toContain('Accept invite');
  });
});

describe('an invite when its email cannot be sent', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    await addOwner(database.getConnectionUri());
  });

  afterAll(async () => {
    await database.stop();
  });

  it.each([
    ['email is not set up', {}, 'not_set_up', 'warn'],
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
      'failed',
      'error',
    ],
  ] as const)(
    'saves and lists the invite when %s, saying why no email went',
    async (_, env, reason, level) => {
      await queryTestDatabase(database.getConnectionUri(), 'truncate invites');
      const api = await startInviteApi(database.getConnectionUri(), env);
      try {
        const created = await api.invite('bo@example.com');

        expect(created).toMatchObject({
          status: 201,
          body: { email: 'bo@example.com', delivery: { sent: false, reason } },
        });
        expect(await api.list()).toMatchObject({
          status: 200,
          body: { items: [{ id: created.body.id, email: 'bo@example.com' }] },
        });
        expect(api.logger.at(level)).toEqual([
          expect.stringMatching(/^Email invite to an unknown address: (not set up|failed)/),
        ]);
      } finally {
        await api.stop();
      }
    },
  );
});
