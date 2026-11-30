import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import {
  completeReset,
  lookUpResetLink,
  mailEnv,
  makeTestResetLink,
  publicUrl,
  resetLinkDead,
  waitForLogLine,
} from '../testing/password-resets.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, deactivateMembership, signIn } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

const hour = 60 * 60 * 1000;
const newPassword = 'a brand new sentence here';

describe('POST /api/v1/password-resets/complete', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let token: string;
  const logger = new RecordingLogger();
  const clock = new TestClock();
  const complete = (password: unknown, options?: { cookie?: string }) =>
    completeReset(url, { token, password }, options);
  const makeLink = (userId: string) =>
    makeTestResetLink(database.getConnectionUri(), userId, clock.now());

  /** Signs in with `password` as the owner: the answer's status. */
  async function signInStatus(password: string): Promise<number> {
    const response = await fetch(`${url}/api/v1/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: owner.email, password }),
    });
    return response.status;
  }

  const meStatus = async (cookie: string) =>
    (await fetch(`${url}/api/v1/me`, { headers: { cookie } })).status;

  beforeAll(async () => {
    [database, mailpit] = await Promise.all([startTestDatabase(), startTestMailpit()]);
    clock.set(new Date('2026-05-04T08:00:00.000Z'));
    api = await startApi(testApiEnv(database.getConnectionUri(), mailEnv(mailpit)), {
      logger,
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    url = await api.getUrl();
  });

  beforeEach(async () => {
    // Each test starts past the last one's brake windows.
    clock.set(new Date(clock.now().getTime() + hour));
    await queryTestDatabase(database.getConnectionUri(), emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
    token = await makeLink(owner.userId);
    await mailpit.clear();
    logger.entries.length = 0;
  });

  afterAll(async () => {
    await api.close();
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  it('sets the new password, ends every session and sets no cookie', async () => {
    const [first, second] = [await signIn(url, owner), await signIn(url, owner)];

    const answer = await complete(newPassword, { cookie: first });

    expect(answer).toEqual({ status: 204, retryAfter: null, body: '', setCookies: [] });
    expect(await meStatus(first)).toBe(401);
    expect(await meStatus(second)).toBe(401);
    expect(await signInStatus(owner.password)).toBe(401);
    expect(await signInStatus(newPassword)).toBe(200);
    expect(logger.at('log')).toContain(`Password reset for user ${owner.userId}, 2 sessions ended`);
  });

  it('spends the link: it is dead for lookup and for a second try', async () => {
    expect((await complete(newPassword)).status).toBe(204);

    expect(await lookUpResetLink(url, token)).toEqual(resetLinkDead);
    expect(await complete('another new sentence')).toMatchObject(resetLinkDead);
  });

  it("lifts the sign-in pause on the user's email", async () => {
    for (let i = 0; i < 5; i++) await signInStatus('a wrong guess');
    expect(await signInStatus(owner.password)).toBe(429);

    expect((await complete(newPassword)).status).toBe(204);

    expect(await signInStatus(newPassword)).toBe(200);
  });

  it('emails the password-changed notice after the reply', async () => {
    clock.set(new Date('2026-06-01T09:05:00.000Z'));
    token = await makeLink(owner.userId);

    expect((await complete(newPassword)).status).toBe(204);

    const email = await vi.waitFor(
      async () => {
        const caught = await mailpit.latestTo(owner.email);
        if (!caught) throw new Error('No notice yet');
        return caught;
      },
      { timeout: 10_000, interval: 100 },
    );
    expect(email.From).toEqual({ Name: 'Acme Docs', Address: 'paperstack@example.com' });
    expect(email.Subject).toBe('Your PaperStack password was changed');
    expect(email.Text).toBe(
      [
        'Acme Docs',
        '',
        'Your password was changed',
        '',
        'The password for Ann@Example.com on PaperStack for Acme Docs was changed on 1 June 2026, 09:05 UTC.',
        '',
        "If this was you, there's nothing else to do.",
        '',
        "If it wasn't you, reset your password now and tell whoever runs PaperStack here.",
        '',
        'Reset your password:',
        `${publicUrl}/forgot-password`,
        '',
        '--',
        'Sent by PaperStack for Acme Docs.',
        publicUrl,
        '',
      ].join('\n'),
    );
    expect(await waitForLogLine(logger, 'Email password-changed to')).toBe(
      `Email password-changed to user ${owner.userId}: sent`,
    );
  });

  it.each([
    ['too short', 'short one', 'Must be at least 12 characters.'],
    ['too common', 'password1234', 'Too common. Choose something harder to guess.'],
    ['the email', 'ANN@example.com', 'Must not be the same as the email.'],
  ])(
    'refuses a password that is %s, on the password field, and keeps the link',
    async (_, password, message) => {
      expect(await complete(password)).toMatchObject({
        status: 400,
        body: { code: 'validation_failed', errors: [{ field: 'password', message }] },
      });
      expect((await lookUpResetLink(url, token)).status).toBe(200);
      expect(await signInStatus(owner.password)).toBe(200);
    },
  );

  it('answers 404 reset_link_dead for a made-up, expired or replaced link, changing nothing', async () => {
    expect(await completeReset(url, { token: 'made-up', password: newPassword })).toMatchObject(
      resetLinkDead,
    );

    const older = token;
    token = await makeLink(owner.userId);
    expect(await completeReset(url, { token: older, password: newPassword })).toMatchObject(
      resetLinkDead,
    );

    clock.set(new Date(clock.now().getTime() + hour));
    expect(await complete(newPassword)).toMatchObject(resetLinkDead);
    expect(await signInStatus(owner.password)).toBe(200);
  });

  it('answers 404 reset_link_dead once its user is deactivated', async () => {
    const mo = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
    token = await makeLink(mo.userId);
    await deactivateMembership(database.getConnectionUri(), mo.membershipId);

    expect(await complete(newPassword)).toMatchObject(resetLinkDead);
  });

  it('answers 400 validation_failed without a token, or with extra fields', async () => {
    expect((await completeReset(url, { password: newPassword })).status).toBe(400);
    const extra = await fetch(`${url}/api/v1/password-resets/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, password: newPassword, extra: 1 }),
    });
    expect(extra.status).toBe(400);
  });

  it('refuses a cross-site request with 403 csrf_rejected', async () => {
    const response = await fetch(`${url}/api/v1/password-resets/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ token, password: newPassword }),
    });

    expect(response.status).toBe(403);
    expect(await signInStatus(owner.password)).toBe(200);
  });

  it('never logs the token or a password', async () => {
    await complete('short one');
    expect((await complete(newPassword)).status).toBe(204);
    await waitForLogLine(logger, `Email password-changed to user ${owner.userId}: sent`);

    const logged = logger.entries.map((entry) => entry.message).join('\n');
    expect(logged).not.toContain(token);
    expect(logged).not.toContain(newPassword);
    expect(logged).not.toContain('short one');
  });
});
