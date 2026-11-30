import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import {
  lookUpResetLink,
  mailEnv,
  makeTestResetLink,
  resetLinkDead,
  waitForLogLine,
} from '../testing/password-resets.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, signIn } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

const hour = 60 * 60 * 1000;
const newPassword = 'a brand new sentence here';

describe('PUT /api/v1/me/password', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  const logger = new RecordingLogger();
  const clock = new TestClock();

  /**
   * Changes the password as the browser holding `cookie`: status, `retry-after`, body and the
   * cookies set.
   */
  async function change(
    cookie: string,
    body: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) {
    const response = await fetch(`${url}/api/v1/me/password`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie, ...headers },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    return {
      status: response.status,
      retryAfter: response.headers.get('retry-after'),
      body: text === '' ? '' : (JSON.parse(text) as Record<string, unknown>),
      setCookies: response.headers.getSetCookie(),
    };
  }

  const changeFrom = (cookie: string, currentPassword: string, password = newPassword) =>
    change(cookie, { currentPassword, newPassword: password });

  const meStatus = async (cookie: string) =>
    (await fetch(`${url}/api/v1/me`, { headers: { cookie } })).status;

  /** Signs in with `password` as the owner: the answer's status. */
  async function signInStatus(password: string): Promise<number> {
    const response = await fetch(`${url}/api/v1/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: owner.email, password }),
    });
    return response.status;
  }

  /** The cookie a browser sends back after `setCookies`. */
  const cookieOf = (setCookies: string[]) => setCookies[0]?.split(';')[0] ?? '';

  const wrongCurrentPassword = {
    status: 400,
    body: {
      type: 'about:blank',
      title: 'Bad Request',
      status: 400,
      code: 'wrong_current_password',
      detail: 'Your current password is incorrect.',
    },
  };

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
    await mailpit.clear();
    logger.entries.length = 0;
  });

  afterAll(async () => {
    await api.close();
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  it('changes the password and moves this browser to a brand-new session', async () => {
    const browser = await signIn(url, owner);

    const answer = await changeFrom(browser, owner.password);

    expect(answer).toMatchObject({ status: 204, body: '' });
    const fresh = cookieOf(answer.setCookies);
    expect(fresh).toMatch(/^paperstack_session=/);
    expect(fresh).not.toBe(browser);
    expect(answer.setCookies[0]).toContain('Max-Age=1209600');
    expect(await meStatus(fresh)).toBe(200);
    expect(await meStatus(browser)).toBe(401);
    expect(await signInStatus(owner.password)).toBe(401);
    expect(await signInStatus(newPassword)).toBe(200);
  });

  it("ends the user's other sessions, not anyone else's, and logs how many", async () => {
    const [browser, other, another] = [
      await signIn(url, owner),
      await signIn(url, owner),
      await signIn(url, owner),
    ];
    const mo = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
    const moBrowser = await signIn(url, mo);

    const answer = await changeFrom(browser, owner.password);

    expect(answer.status).toBe(204);
    expect(await meStatus(other)).toBe(401);
    expect(await meStatus(another)).toBe(401);
    expect(await meStatus(moBrowser)).toBe(200);
    expect(logger.at('log')).toContain(
      `Password changed for user ${owner.userId}, 2 other sessions ended`,
    );
  });

  it('kills an open reset link of the user', async () => {
    const token = await makeTestResetLink(database.getConnectionUri(), owner.userId, clock.now());
    const browser = await signIn(url, owner);

    expect((await changeFrom(browser, owner.password)).status).toBe(204);

    expect(await lookUpResetLink(url, token)).toEqual(resetLinkDead);
  });

  it('emails the password-changed notice', async () => {
    const browser = await signIn(url, owner);

    expect((await changeFrom(browser, owner.password)).status).toBe(204);

    const email = await vi.waitFor(
      async () => {
        const caught = await mailpit.latestTo(owner.email);
        if (!caught) throw new Error('No notice yet');
        return caught;
      },
      { timeout: 10_000, interval: 100 },
    );
    expect(email.Subject).toBe('Your PaperStack password was changed');
    expect(await waitForLogLine(logger, 'Email password-changed to')).toBe(
      `Email password-changed to user ${owner.userId}: sent`,
    );
  });

  it('verifies the current password NFKC-normalized, as sign-in does', async () => {
    // The ligature "ﬁ" is NFKC "fi": typed either way, it is the same password.
    const mo = await addPerson(database.getConnectionUri(), owner.organizationId, 'member', {
      password: 'ﬁve quiet river stones',
    });
    const browser = await signIn(url, mo);

    expect((await changeFrom(browser, 'five quiet river stones')).status).toBe(204);
  });

  it('answers 400 wrong_current_password for a wrong current password, still signed in', async () => {
    const browser = await signIn(url, owner);

    expect(await changeFrom(browser, 'not my password at all')).toMatchObject(wrongCurrentPassword);

    expect(await meStatus(browser)).toBe(200);
    expect(await signInStatus(owner.password)).toBe(200);
  });

  it('counts wrong current passwords with wrong sign-ins: then 429, still signed in', async () => {
    const browser = await signIn(url, owner);
    for (let i = 0; i < 3; i++) await signInStatus('a wrong guess');
    for (let i = 0; i < 2; i++) {
      expect(await changeFrom(browser, 'not my password at all')).toMatchObject(
        wrongCurrentPassword,
      );
    }

    const paused = await changeFrom(browser, owner.password);

    expect(paused).toMatchObject({
      status: 429,
      retryAfter: '900',
      body: {
        code: 'too_many_attempts',
        detail: 'Too many wrong passwords. Try again in a few minutes. You stay signed in.',
      },
    });
    expect(await signInStatus(owner.password)).toBe(429);
    expect(await meStatus(browser)).toBe(200);
  });

  it('clears the wrong sign-in count on success', async () => {
    const browser = await signIn(url, owner);
    for (let i = 0; i < 4; i++) await signInStatus('a wrong guess');

    const answer = await changeFrom(browser, owner.password);
    expect(answer.status).toBe(204);

    for (let i = 0; i < 4; i++) await signInStatus('a wrong guess');
    expect(await signInStatus(newPassword)).toBe(200);
  });

  it.each([
    ['too short', 'short one', 'Must be at least 12 characters.'],
    ['too common', 'password1234', 'Too common. Choose something harder to guess.'],
    [
      'the current one',
      'correct horse battery staple',
      'Must be different from your current password.',
    ],
    ['the email', 'ANN@example.com', 'Must not be the same as the email.'],
  ])('refuses a new password that is %s, changing nothing', async (_, password, message) => {
    const browser = await signIn(url, owner);

    expect(await changeFrom(browser, owner.password, password)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'newPassword', message }] },
    });
    expect(await meStatus(browser)).toBe(200);
    expect(await signInStatus(owner.password)).toBe(200);
  });

  it('checks the new password before the current one, and lists every bad field', async () => {
    const browser = await signIn(url, owner);

    const answer = await change(browser, { newPassword: 'short one' });

    expect(answer).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
    expect((answer.body as { errors: { field: string }[] }).errors.map((e) => e.field)).toEqual(
      expect.arrayContaining(['currentPassword', 'newPassword']),
    );
    const ruleBreak = await changeFrom(browser, 'not my password at all', 'short one');
    expect(ruleBreak).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
    // Not counted as a wrong password: four more wrong tries still leave sign-in open.
    for (let i = 0; i < 4; i++) await signInStatus('a wrong guess');
    expect(await signInStatus(owner.password)).toBe(200);
  });

  it('refuses extra fields', async () => {
    const browser = await signIn(url, owner);

    const answer = await change(browser, {
      currentPassword: owner.password,
      newPassword,
      extra: 1,
    });

    expect(answer.status).toBe(400);
  });

  it('refuses a signed-out caller with 401', async () => {
    expect(await changeFrom('', owner.password)).toMatchObject({
      status: 401,
      body: { code: 'not_signed_in' },
    });
    expect(await signInStatus(owner.password)).toBe(200);
  });

  it('refuses a cross-site request with 403 csrf_rejected', async () => {
    const browser = await signIn(url, owner);

    const answer = await change(
      browser,
      { currentPassword: owner.password, newPassword },
      { 'sec-fetch-site': 'cross-site' },
    );

    expect(answer).toMatchObject({ status: 403, body: { code: 'csrf_rejected' } });
    expect(await signInStatus(owner.password)).toBe(200);
  });

  it('lets any role change their own password', async () => {
    const mo = await addPerson(database.getConnectionUri(), owner.organizationId, 'viewer');
    const browser = await signIn(url, mo);

    expect((await changeFrom(browser, mo.password)).status).toBe(204);
  });

  it('never logs a password', async () => {
    const browser = await signIn(url, owner);
    await changeFrom(browser, 'not my password at all');
    await changeFrom(browser, owner.password, 'short one');
    expect((await changeFrom(browser, owner.password)).status).toBe(204);
    await waitForLogLine(logger, `Email password-changed to user ${owner.userId}: sent`);

    const logged = logger.entries.map((entry) => entry.message).join('\n');
    for (const password of [owner.password, newPassword, 'not my password at all', 'short one']) {
      expect(logged).not.toContain(password);
    }
  });
});
