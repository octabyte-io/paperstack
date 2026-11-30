import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import {
  askForResetLink,
  completeReset,
  mailEnv,
  makeTestResetLink,
} from '../testing/password-resets.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, signIn } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

const hour = 60 * 60 * 1000;
const newPassword = 'a brand new sentence here';

describe('a completed password reset and verify email', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  const clock = new TestClock();
  const sql = (statement: string, values?: unknown[]) =>
    queryTestDatabase(database.getConnectionUri(), statement, values);

  const verifiedAt = async () =>
    (await sql('select verified_at from users where id = $1', [owner.userId]))[0]?.verified_at;

  /** Sends Ann a verify link through the api, signed in, and answers its token. */
  async function sendVerifyLink(): Promise<string> {
    const cookie = await signIn(url, owner);
    const response = await fetch(`${url}/api/v1/me/email-verification`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(response.status).toBe(204);
    const email = await mailpit.latestTo(owner.email);
    const token = /\/verify-email#([\w-]+)/.exec(email?.Text ?? '')?.[1];
    if (token === undefined) throw new Error('No verify link came');
    await mailpit.clear();
    return token;
  }

  /** Chooses a new password for Ann with a fresh reset link. */
  async function resetPassword(): Promise<void> {
    const token = await makeTestResetLink(database.getConnectionUri(), owner.userId, clock.now());
    expect((await completeReset(url, { token, password: newPassword })).status).toBe(204);
  }

  const confirmStatus = async (token: string) =>
    (
      await fetch(`${url}/api/v1/email-verification/confirm`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      })
    ).status;

  beforeAll(async () => {
    [database, mailpit] = await Promise.all([startTestDatabase(), startTestMailpit()]);
    clock.set(new Date('2026-05-04T08:00:00.000Z'));
    api = await startApi(testApiEnv(database.getConnectionUri(), mailEnv(mailpit)), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    url = await api.getUrl();
  });

  beforeEach(async () => {
    // Each test starts past the last one's brake windows.
    clock.set(new Date(clock.now().getTime() + hour));
    await sql(emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
    await mailpit.clear();
  });

  afterAll(async () => {
    await api.close();
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  it('verifies an unverified user at the reset time and kills their verify link', async () => {
    const verifyToken = await sendVerifyLink();
    clock.set(new Date(clock.now().getTime() + 1000));

    await resetPassword();

    expect(await verifiedAt()).toEqual(clock.now());
    expect(await sql('select * from verify_links')).toEqual([]);
    expect(await confirmStatus(verifyToken)).toBe(404);
  });

  it('keeps the first verified date of a user verified earlier', async () => {
    const earlier = new Date('2026-02-01T00:00:00.000Z');
    await sql('update users set verified_at = $1', [earlier]);

    await resetPassword();

    expect(await verifiedAt()).toEqual(earlier);
  });

  it('still emails reset links to an unverified user', async () => {
    expect(await verifiedAt()).toBeNull();

    expect((await askForResetLink(url, owner.email)).status).toBe(202);

    const email = await vi.waitFor(
      async () => {
        const caught = await mailpit.latestTo(owner.email);
        if (!caught) throw new Error('No reset email yet');
        return caught;
      },
      { timeout: 10_000, interval: 100 },
    );
    expect(email.Subject).toBe('Reset your PaperStack password');
  });
});
