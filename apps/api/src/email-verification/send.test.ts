import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, signIn } from '../testing/users.js';

const publicUrl = 'https://docs.example.com';
const fromAddress = 'paperstack@example.com';
const minutes = (count: number) => count * 60 * 1000;
const days = (count: number) => count * 24 * 60 * minutes(1);
const linkPattern = new RegExp(`^${publicUrl}/verify-email#([A-Za-z0-9_-]{43})$`);
const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');

/** The settings a self-hoster would put in `.env` to send through `host:port`. */
const emailEnv = (host: string, port: number): NodeJS.ProcessEnv => ({
  SMTP_HOST: host,
  SMTP_PORT: String(port),
  SMTP_SECURITY: 'none',
  SMTP_FROM_ADDRESS: fromAddress,
  PUBLIC_URL: publicUrl,
});

const problem = (status: number, title: string, code: string, detail: string) => ({
  type: 'about:blank',
  title,
  status,
  code,
  detail,
});

describe('sending a verify link', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  const clock = new TestClock();
  const running: INestApplication[] = [];
  const sql = (statement: string, values?: unknown[]) =>
    queryTestDatabase(database.getConnectionUri(), statement, values);

  /** Boots the real api with `env` and signs Ann (the owner) in on it. */
  async function boot(env: NodeJS.ProcessEnv) {
    const logger = new RecordingLogger();
    const api = await startApi(testApiEnv(database.getConnectionUri(), env), {
      logger,
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    running.push(api);
    const url = await api.getUrl();
    const cookie = await signIn(url, owner);
    const send = async (as: string | null = cookie) => {
      const response = await fetch(`${url}/api/v1/me/email-verification`, {
        method: 'POST',
        headers: as === null ? {} : { cookie: as },
      });
      const text = await response.text();
      return {
        status: response.status,
        retryAfter: response.headers.get('retry-after'),
        body: text === '' ? undefined : (JSON.parse(text) as unknown),
      };
    };
    return { logger, send };
  }

  /** The user's verify link row, as stored. */
  const linkRows = () =>
    sql(`select link_hash, expires_at, created_at from verify_links where user_id = $1`, [
      owner.userId,
    ]);

  /** The link in the latest email to Ann. */
  async function latestLink(): Promise<string> {
    const email = await mailpit.latestTo('Ann@Example.com');
    const link = email?.Text.split('\n').find((line) => line.startsWith(`${publicUrl}/verify`));
    if (link === undefined) throw new Error('No verify link came');
    return link;
  }

  const tokenOf = (link: string) => linkPattern.exec(link)?.[1] ?? '';

  let api: Awaited<ReturnType<typeof boot>>;

  beforeAll(async () => {
    [database, mailpit] = await Promise.all([startTestDatabase(), startTestMailpit()]);
    await migrateDatabase(database.getConnectionUri());
    owner = await addOwner(database.getConnectionUri());
    clock.set(new Date('2026-03-01T09:00:00.000Z'));
    api = await boot(emailEnv(mailpit.smtp.host, mailpit.smtp.port));
  });

  afterAll(async () => {
    await Promise.all(running.map((started) => started.close()));
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  beforeEach(async () => {
    await mailpit.clear();
    await sql('delete from verify_links');
    await sql('update users set verified_at = null');
    api.logger.entries.length = 0;
  });

  afterEach(() => {
    // Past the brake's 15 minutes, so each test starts with a fresh count.
    clock.set(new Date(clock.now().getTime() + minutes(15)));
  });

  it('emails a verify link from the organization and keeps only its hash, for 3 days', async () => {
    const now = clock.now();

    expect(await api.send()).toEqual({ status: 204, retryAfter: null, body: undefined });

    const email = await mailpit.latestTo('Ann@Example.com');
    const link = await latestLink();
    expect(link).toMatch(linkPattern);
    expect(email?.From).toEqual({ Name: 'Acme Docs', Address: fromAddress });
    expect(email?.ReplyTo).toEqual([]);
    expect(email?.Subject).toBe('Verify your email for PaperStack');
    const paragraphs = [
      'Hi Ann Lee, please verify that Ann@Example.com is your email address. This makes sure emails from PaperStack, like password resets, reach you.',
      'This link works once and expires in 3 days. If you asked for more than one, use the newest email.',
      "Didn't expect this email? Someone may have typed your address by mistake. You can ignore it; nothing will change.",
    ];
    expect(email?.Text).toBe(
      [
        'Acme Docs',
        '',
        'Verify your email address',
        '',
        ...paragraphs.flatMap((paragraph) => [paragraph, '']),
        'Verify email address:',
        link,
        '',
        '--',
        'Sent by PaperStack for Acme Docs.',
        publicUrl,
        '',
      ].join('\n'),
    );
    const html = email?.HTML ?? '';
    expect(html).toContain('Verify your email address</h1>');
    expect(html).toContain(`<a href="${link}"`);
    expect(html).toContain('>Verify email address</a>');
    expect(html).toContain('Button not working? Copy this link:');
    expect(html).toContain('This link works once and expires in 3 days.');
    expect(html).toContain('Didn&#39;t expect this email?');
    expect(await linkRows()).toEqual([
      {
        link_hash: sha256(tokenOf(link)),
        expires_at: new Date(now.getTime() + days(3)),
        created_at: now,
      },
    ]);
  });

  it('replaces the link on a resend, so only the newest one is kept', async () => {
    await api.send();
    const first = tokenOf(await latestLink());
    await mailpit.clear();

    expect((await api.send()).status).toBe(204);

    const second = tokenOf(await latestLink());
    expect(second).not.toBe(first);
    expect((await linkRows()).map((row) => row.link_hash)).toEqual([sha256(second)]);
  });

  it('refuses a caller who is not signed in', async () => {
    const answer = await api.send(null);

    expect(answer.status).toBe(401);
    expect(await mailpit.latestTo('Ann@Example.com')).toBeUndefined();
  });

  it('refuses an already verified user with 409 already_verified, making no link and sending nothing', async () => {
    await sql(`update users set verified_at = '2026-02-01T00:00:00Z'`);

    expect(await api.send()).toEqual({
      status: 409,
      retryAfter: null,
      body: problem(409, 'Conflict', 'already_verified', 'Your email is already verified.'),
    });
    expect(await mailpit.latestTo('Ann@Example.com')).toBeUndefined();
    expect(await linkRows()).toEqual([]);
  });

  it('pauses a user on their 6th send in 15 minutes, sending no 6th email, and lets them send after', async () => {
    for (let i = 0; i < 5; i++) expect((await api.send()).status).toBe(204);
    const fifth = tokenOf(await latestLink());
    await mailpit.clear();

    expect(await api.send()).toEqual({
      status: 429,
      retryAfter: '900',
      body: problem(
        429,
        'Too Many Requests',
        'too_many_attempts',
        'Too many verify emails sent. Try again in a few minutes.',
      ),
    });
    expect(await mailpit.latestTo('Ann@Example.com')).toBeUndefined();
    expect((await linkRows()).map((row) => row.link_hash)).toEqual([sha256(fifth)]);

    clock.set(new Date(clock.now().getTime() + minutes(15)));
    expect((await api.send()).status).toBe(204);
  });

  it('counts only real sends: presses while already verified never pause sending', async () => {
    await sql(`update users set verified_at = '2026-02-01T00:00:00Z'`);
    for (let i = 0; i < 6; i++) expect((await api.send()).status).toBe(409);
    await sql('update users set verified_at = null');

    expect((await api.send()).status).toBe(204);
  });

  it('logs one line per send naming the kind and the user by id, never the email, token or link', async () => {
    await api.send();
    const link = await latestLink();

    const messages = api.logger.entries.map((entry) => entry.message);
    expect(messages.filter((message) => message.includes(owner.userId))).toEqual([
      `Email verify to user ${owner.userId}: sent`,
    ]);
    expect(messages.join('\n')).not.toMatch(/example\.com/i);
    expect(messages.join('\n')).not.toContain(tokenOf(link));
  });

  it('keeps at most one link per user: a second row for the same user is refused', async () => {
    await api.send();

    await expect(
      sql(
        `insert into verify_links (user_id, link_hash, expires_at, created_at)
         values ($1, 'another-hash', now(), now())`,
        [owner.userId],
      ),
    ).rejects.toThrow(/duplicate key/);
  });

  describe('when the email cannot go out', () => {
    it('answers 409 email_not_set_up when the api has no mail server', async () => {
      const notSetUp = await boot({});

      expect(await notSetUp.send()).toEqual({
        status: 409,
        retryAfter: null,
        body: problem(
          409,
          'Conflict',
          'email_not_set_up',
          "Email isn't set up yet. Set it up in Settings, then try again.",
        ),
      });
      expect(notSetUp.logger.at('warn')).toContain(
        `Email verify to user ${owner.userId}: not set up`,
      );
    });

    it('counts no presses while email is off, so they never pause sending', async () => {
      const notSetUp = await boot({});

      for (let i = 0; i < 6; i++) {
        expect((await notSetUp.send()).body).toMatchObject({ code: 'email_not_set_up' });
      }
    });

    it('answers 502 email_send_failed when the mail server is unreachable, keeping the older link', async () => {
      await api.send();
      const before = await linkRows();
      // Port 9 (discard) on this machine: nothing listens there.
      const broken = await boot(emailEnv('127.0.0.1', 9));

      expect(await broken.send()).toEqual({
        status: 502,
        retryAfter: null,
        body: problem(
          502,
          'Bad Gateway',
          'email_send_failed',
          "Couldn't send the email. Try again later.",
        ),
      });
      expect(await linkRows()).toEqual(before);
    });
  });
});
