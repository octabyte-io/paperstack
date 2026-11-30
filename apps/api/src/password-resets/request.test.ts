import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, deactivateMembership } from '../testing/users.js';
import { askForResetLink, mailEnv, publicUrl, waitForLogLine } from '../testing/password-resets.js';
import { emptyDatabaseSql } from '../testing/audit.js';

describe('POST /api/v1/password-resets', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let api: INestApplication;
  let url: string;
  let organizationId: string;
  let ownerId: string;
  const logger = new RecordingLogger();
  const clock = new TestClock();
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);
  /** How many asks this test answered 202: each looks up, makes a link and emails after that. */
  let answered = 0;
  const ask = async (email: unknown, ip?: string) => {
    const answer = await askForResetLink(url, email, ip);
    if (answer.status === 202) answered++;
    return answer;
  };
  /** A log line that ends what one 202 ask does after its answer. */
  const askDone =
    /^Reset asked( for .+)?: (no such user|deactivated|failed: )|^Email reset to .+: (sent|failed)/;

  /** The newest email to `address`, waiting up to 10 s for it to arrive. */
  async function emailTo(address: string) {
    return vi.waitFor(
      async () => {
        const email = await mailpit.latestTo(address);
        if (!email) throw new Error(`No email to ${address} yet`);
        return email;
      },
      { timeout: 10_000, interval: 100 },
    );
  }

  /** The reset link's token in an email's text. */
  const tokenIn = (text: string) => /\/reset-password#([\w-]+)\n/.exec(text)?.[1];

  beforeAll(async () => {
    [database, mailpit] = await Promise.all([startTestDatabase(), startTestMailpit()]);
    api = await startApi(testApiEnv(database.getConnectionUri(), mailEnv(mailpit)), {
      logger,
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    url = await api.getUrl();
  });

  beforeEach(async () => {
    // Each test starts past the last one's per-email brake window.
    clock.set(new Date(clock.now().getTime() + 15 * 60 * 1000));
    await sql(emptyDatabaseSql);
    ({ organizationId, userId: ownerId } = await addOwner(database.getConnectionUri()));
    await mailpit.clear();
    logger.entries.length = 0;
    answered = 0;
  });

  // The next test's truncate must not run while this test's last asks still look up users or make
  // links: the two lock the same tables in opposite orders, and Postgres then finds a deadlock.
  afterEach(async () => {
    await vi.waitFor(
      () => {
        expect(logger.entries.filter((entry) => askDone.test(entry.message))).toHaveLength(
          answered,
        );
      },
      { timeout: 10_000, interval: 50 },
    );
  });

  afterAll(async () => {
    await api.close();
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  it('answers 202 with no body and emails an active user their reset link', async () => {
    const answer = await ask('Ann@Example.com');

    expect(answer).toMatchObject({ status: 202, body: '' });
    const email = await emailTo('Ann@Example.com');
    expect(email.From).toEqual({ Name: 'Acme Docs', Address: 'paperstack@example.com' });
    expect(email.ReplyTo).toEqual([]);
    expect(email.Subject).toBe('Reset your PaperStack password');
    const token = tokenIn(email.Text) ?? '';
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(email.Text).toBe(
      [
        'Acme Docs',
        '',
        'Reset your password',
        '',
        'Someone asked to reset the password for Ann@Example.com on PaperStack for Acme Docs.',
        '',
        'Choose a new password with the button below. This link works once, for 1 hour.',
        '',
        "Didn't ask for this? You can ignore this email. Your password stays the same.",
        '',
        'Choose a new password:',
        `${publicUrl}/reset-password#${token}`,
        '',
        '--',
        'Sent by PaperStack for Acme Docs.',
        publicUrl,
        '',
      ].join('\n'),
    );
    expect(email.HTML).toContain(`<a href="${publicUrl}/reset-password#${token}"`);
    expect(email.HTML).toContain('Choose a new password</a>');
  });

  it('matches the email ignoring case and spaces, sending to the email as the user typed it', async () => {
    expect((await ask('  ann@EXAMPLE.com ')).status).toBe(202);

    const email = await emailTo('Ann@Example.com');
    expect(email.Text).toContain('the password for Ann@Example.com on PaperStack');
    expect(await waitForLogLine(logger, `Reset asked for user ${ownerId}:`)).toBe(
      `Reset asked for user ${ownerId}: link made`,
    );
  });

  it('answers an unknown email the same 202, sends nothing and logs it', async () => {
    expect(await ask('nobody@example.com')).toMatchObject({ status: 202, body: '' });

    await waitForLogLine(logger, 'Reset asked for an unknown address: no such user');
    expect(await mailpit.latestTo('nobody@example.com')).toBeUndefined();
  });

  it('answers a deactivated user the same 202 but sends no email and makes no link', async () => {
    const mo = await addPerson(database.getConnectionUri(), organizationId, 'member');
    await deactivateMembership(database.getConnectionUri(), mo.membershipId);

    expect(await ask(mo.email)).toMatchObject({ status: 202, body: '' });

    await waitForLogLine(logger, `Reset asked for user ${mo.userId}: deactivated`);
    expect(await mailpit.latestTo(mo.email)).toBeUndefined();
    expect(await sql('select user_id from password_resets')).toEqual([]);
  });

  it('keeps one link per user: a new request replaces the older link', async () => {
    await ask('ann@example.com');
    const first = tokenIn((await emailTo('Ann@Example.com')).Text);
    await mailpit.clear();

    await ask('ann@example.com');
    const second = tokenIn((await emailTo('Ann@Example.com')).Text) ?? '';

    expect(second).not.toBe(first);
    const hash = createHash('sha256').update(second).digest('hex');
    expect(await sql('select link_hash from password_resets')).toEqual([{ link_hash: hash }]);
  });

  it('makes the link work for 1 hour from when it was asked for', async () => {
    const asked = clock.now();
    await ask('ann@example.com');
    await emailTo('Ann@Example.com');

    const [row] = await sql('select created_at, expires_at from password_resets');
    expect(row).toEqual({
      created_at: asked,
      expires_at: new Date(asked.getTime() + 60 * 60 * 1000),
    });
  });

  it('never logs the token or the link', async () => {
    await ask('ann@example.com');
    const token = tokenIn((await emailTo('Ann@Example.com')).Text) ?? '';
    await waitForLogLine(logger, `Email reset to user ${ownerId}: sent`);

    const logged = logger.entries.map((entry) => entry.message).join('\n');
    expect(token).not.toBe('');
    expect(logged).not.toContain(token);
    expect(logged).not.toContain('reset-password#');
  });

  it('answers 400 validation_failed for a missing or malformed email, or extra fields', async () => {
    for (const body of [{}, { email: 'not an email' }, { email: 'a@example.com', extra: 1 }]) {
      const response = await fetch(`${url}/api/v1/password-resets`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'validation_failed' });
    }
  });

  it('refuses a cross-site request with 403 csrf_rejected', async () => {
    const response = await fetch(`${url}/api/v1/password-resets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ email: 'ann@example.com' }),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'csrf_rejected' });
  });

  describe('the brake per email', () => {
    const tooManyResetRequests = {
      type: 'about:blank',
      title: 'Too Many Requests',
      status: 429,
      code: 'too_many_attempts',
      detail: 'Too many reset requests. Try again in a few minutes.',
    };

    it('refuses the 4th request for one email in 15 minutes, unknown emails alike', async () => {
      for (let i = 0; i < 3; i++) {
        expect((await ask('Nobody@Example.com', `192.0.2.${String(i)}`)).status).toBe(202);
      }

      expect(await ask(' nobody@example.com', '192.0.2.9')).toEqual({
        status: 429,
        retryAfter: '900',
        body: tooManyResetRequests,
      });
      expect(logger.at('warn')).toEqual([
        'Reset requests paused for 15 minutes for an unknown address after too many tries',
        'Reset asked: paused',
      ]);
      expect((await ask('ann@example.com')).status).toBe(202);
    });

    it('counts known emails the same way, sending no email while paused', async () => {
      for (let i = 0; i < 3; i++) expect((await ask('ann@example.com')).status).toBe(202);
      await vi.waitFor(() => {
        expect(logger.at('log').filter((line) => line.endsWith('link made'))).toHaveLength(3);
      });

      expect((await ask('ann@example.com')).status).toBe(429);
      expect(logger.at('warn')).toContain(
        `Reset requests paused for 15 minutes for user ${ownerId} after too many tries`,
      );
      clock.set(new Date(clock.now().getTime() + 15 * 60 * 1000));
      expect((await ask('ann@example.com')).status).toBe(202);
    });
  });
});
