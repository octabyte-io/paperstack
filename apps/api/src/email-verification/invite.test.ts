import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { inviteSomeone } from '../testing/invites.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, signIn } from '../testing/users.js';

describe('accepting an invite and verify email', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  const clock = new TestClock();
  const acceptedAt = new Date('2026-03-01T10:30:00.000Z');
  let teammateCookie: string;
  let acceptAnswer: { user: { emailVerified: boolean } };
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    database = await startTestDatabase();
    clock.set(new Date('2026-03-01T09:00:00.000Z'));
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    url = await api.getUrl();

    const owner = await addOwner(database.getConnectionUri());
    const { token } = await inviteSomeone(url, await signIn(url, owner), 'bo@example.com');
    clock.set(acceptedAt);
    const response = await fetch(`${url}/api/v1/invites/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, name: 'Bo Park', password: 'paper boats float well' }),
    });
    expect(response.status).toBe(200);
    teammateCookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    acceptAnswer = (await response.json()) as typeof acceptAnswer;
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('makes the new teammate verified at the accept time, with no verify link', async () => {
    expect(await sql(`select verified_at from users where email = 'bo@example.com'`)).toEqual([
      { verified_at: acceptedAt },
    ]);
    expect(await sql('select * from verify_links')).toEqual([]);
  });

  it('answers emailVerified: true on accept and in who am I, so no verify notice shows', async () => {
    expect(acceptAnswer.user.emailVerified).toBe(true);
    const me = await fetch(`${url}/api/v1/me`, { headers: { cookie: teammateCookie } });
    expect(((await me.json()) as typeof acceptAnswer).user.emailVerified).toBe(true);
  });

  it('refuses to send the new teammate a verify link: they are already verified', async () => {
    const response = await fetch(`${url}/api/v1/me/email-verification`, {
      method: 'POST',
      headers: { cookie: teammateCookie },
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'already_verified' });
  });
});
