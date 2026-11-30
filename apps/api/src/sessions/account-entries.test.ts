import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { completeReset, makeTestResetLink } from '../testing/password-resets.js';
import { FailingRecorder, readAuditLog } from '../testing/audit.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, deactivateMembership, signIn } from '../testing/users.js';

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

const firefoxOnLinux = 'Mozilla/5.0 (X11; Linux x86_64; rv:142.0) Gecko/20100101 Firefox/142.0';

/** How many people the tests have made: each gets an email of their own. */
let people = 0;

describe('account activity in the audit log', () => {
  let harness: Harness;

  beforeAll(async () => {
    harness = await startUploadHarness();
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** A new Member, Mo Diaz, with an email nobody has used yet. */
  const member = () =>
    addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      email: `mo${String(++people)}@example.com`,
    });

  /**
   * Signs in with `email` and `password` from the visitor at 203.0.113.7 on Firefox (handed over by
   * the test, which stands in for web: the one hop the api believes), and answers the status.
   */
  async function signInFromAfar(email: string, password: string): Promise<number> {
    const response = await fetch(`${harness.url}/api/v1/session`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.7',
        'user-agent': firefoxOnLinux,
      },
      body: JSON.stringify({ email, password }),
    });
    await response.text();
    return response.status;
  }

  /** Calls `path` with `method` as `cookie`'s holder, from Firefox, and answers the status. */
  async function send(method: string, path: string, cookie: string, body?: object) {
    const response = await fetch(`${harness.url}${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json', 'user-agent': firefoxOnLinux },
      body: body && JSON.stringify(body),
    });
    await response.text();
    return response.status;
  }

  const log = () => readAuditLog(harness.url, harness.cookie);

  /** The ids of the live sessions of user `userId`, oldest first. */
  const sessionsOf = async (userId: string) =>
    (
      await harness.sql('select id::text from sessions where user_id = $1 order by created_at', [
        userId,
      ])
    ).map(({ id }) => String(id));

  it('records user.signed_in by the person, from the visitor web handed over', async () => {
    const mo = await member();

    expect(await signInFromAfar(mo.email, mo.password)).toBe(200);

    expect(await log()).toEqual([
      expect.objectContaining({
        activity: 'user.signed_in',
        doer: {
          kind: 'person',
          userId: mo.userId,
          name: 'Mo Diaz',
          email: mo.email,
          pluginName: null,
          pluginVersion: null,
        },
        subject: { kind: 'person', id: mo.userId, name: 'Mo Diaz' },
        details: {},
        ip: '203.0.113.7',
        userAgent: firefoxOnLinux,
        browser: 'Firefox',
        os: 'Linux',
      }),
    ]);
  });

  it('records user.sign_in_failed by someone not signed in, with the typed email and never the password', async () => {
    const mo = await member();

    expect(await signInFromAfar(mo.email, 'not my password at all')).toBe(401);

    const entries = await log();
    expect(entries).toEqual([
      expect.objectContaining({
        activity: 'user.sign_in_failed',
        doer: {
          kind: 'not_signed_in',
          userId: null,
          name: null,
          email: null,
          pluginName: null,
          pluginVersion: null,
        },
        subject: { kind: 'person', id: mo.userId, name: 'Mo Diaz' },
        details: { email: mo.email },
        ip: '203.0.113.7',
        userAgent: firefoxOnLinux,
      }),
    ]);
    expect(JSON.stringify(entries)).not.toContain('not my password at all');
  });

  it('records a failed sign-in for an email nobody has, in the install’s one organization', async () => {
    expect(await signInFromAfar('nobody@example.com', 'any old guess here')).toBe(401);

    expect(await log()).toEqual([
      expect.objectContaining({
        activity: 'user.sign_in_failed',
        doer: {
          kind: 'not_signed_in',
          userId: null,
          name: null,
          email: null,
          pluginName: null,
          pluginVersion: null,
        },
        subject: { kind: 'person', id: '', name: 'nobody@example.com' },
        details: { email: 'nobody@example.com' },
      }),
    ]);
  });

  it('records the right password on a deactivated membership as a failed sign-in', async () => {
    const mo = await member();
    await deactivateMembership(harness.databaseUrl, mo.membershipId);

    expect(await signInFromAfar(mo.email, mo.password)).toBe(403);

    expect(await log()).toEqual([
      expect.objectContaining({ activity: 'user.sign_in_failed', details: { email: mo.email } }),
    ]);
  });

  it('records user.signed_out, and nothing for the browsers left signed in', async () => {
    const mo = await member();
    const cookie = await signIn(harness.url, mo);
    await harness.reset();

    expect(await send('DELETE', '/api/v1/session', cookie)).toBe(204);

    expect(await log()).toEqual([
      expect.objectContaining({
        activity: 'user.signed_out',
        doer: expect.objectContaining({ kind: 'person', userId: mo.userId }) as unknown,
        subject: { kind: 'person', id: mo.userId, name: 'Mo Diaz' },
        details: {},
        userAgent: firefoxOnLinux,
      }),
    ]);
  });

  it('records signing out one other browser as user.other_sessions_signed_out "one"', async () => {
    const mo = await member();
    const cookie = await signIn(harness.url, mo);
    await signIn(harness.url, mo);
    const [, other = ''] = await sessionsOf(mo.userId);
    await harness.reset();

    expect(await send('DELETE', `/api/v1/sessions/${other}`, cookie)).toBe(204);

    expect(await log()).toEqual([
      expect.objectContaining({
        activity: 'user.other_sessions_signed_out',
        subject: { kind: 'person', id: mo.userId, name: 'Mo Diaz' },
        details: { browsers: 'one' },
      }),
    ]);
  });

  it('records signing out every other browser as user.other_sessions_signed_out "all", and nothing when there were none', async () => {
    const mo = await member();
    const cookie = await signIn(harness.url, mo);
    await signIn(harness.url, mo);
    await signIn(harness.url, mo);
    await harness.reset();

    expect(await send('DELETE', '/api/v1/sessions', cookie)).toBe(204);
    expect(await send('DELETE', '/api/v1/sessions', cookie)).toBe(204);

    expect(await log()).toEqual([
      expect.objectContaining({
        activity: 'user.other_sessions_signed_out',
        subject: { kind: 'person', id: mo.userId, name: 'Mo Diaz' },
        details: { browsers: 'all' },
      }),
    ]);
  });

  it('records user.password_changed once, not the sessions it ended nor the new one', async () => {
    const mo = await member();
    const cookie = await signIn(harness.url, mo);
    await signIn(harness.url, mo);
    await harness.reset();
    const change = (currentPassword: string) =>
      send('PUT', '/api/v1/me/password', cookie, {
        currentPassword,
        newPassword: 'a brand new password here',
      });

    expect(await change('not my password at all')).toBe(400);
    expect(await change(mo.password)).toBe(204);

    expect(await log()).toEqual([
      expect.objectContaining({
        activity: 'user.password_changed',
        doer: expect.objectContaining({ kind: 'person', userId: mo.userId }) as unknown,
        subject: { kind: 'person', id: mo.userId, name: 'Mo Diaz' },
        details: {},
      }),
    ]);
  });

  it('records user.password_reset by the link’s owner, from the visitor, once', async () => {
    const mo = await member();
    await signIn(harness.url, mo);
    const token = await makeTestResetLink(
      harness.databaseUrl,
      mo.userId,
      harness.api.get(Clock).now(),
    );
    await harness.reset();
    const reset = () =>
      completeReset(
        harness.url,
        { token, password: 'a brand new password here' },
        {
          ip: '203.0.113.7',
        },
      );

    expect(await reset()).toMatchObject({ status: 204 });
    expect(await reset()).toMatchObject({ status: 404 });

    expect(await log()).toEqual([
      expect.objectContaining({
        activity: 'user.password_reset',
        doer: {
          kind: 'person',
          userId: mo.userId,
          name: 'Mo Diaz',
          email: mo.email,
          pluginName: null,
          pluginVersion: null,
        },
        subject: { kind: 'person', id: mo.userId, name: 'Mo Diaz' },
        details: {},
        ip: '203.0.113.7',
      }),
    ]);
  });
});

describe('a failed sign-in that cannot be recorded', () => {
  let harness: Harness;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    harness = await startUploadHarness({ recorder: new FailingRecorder(), logger });
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('answers 500 instead of the usual refusal, the real error in the log only', async () => {
    const response = await fetch(`${harness.url}/api/v1/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: harness.owner.email, password: 'not my password at all' }),
    });
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(text).not.toContain('disk full');
    expect(logger.at('error').join('\n')).toContain('disk full');
  });
});
