import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, signInAs } from '../testing/users.js';
import { inviteLinkDead, inviteSomeone } from '../testing/invites.js';
import { emptyDatabaseSql } from '../testing/audit.js';

describe('POST /api/v1/invites/lookup', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let ownerCookie: string;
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
    const owner = await addOwner(database.getConnectionUri());
    ownerCookie = await signInAs(url, owner.email, owner.password);
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  async function lookUp(token: unknown) {
    const response = await fetch(`${url}/api/v1/invites/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  it('answers the organization, the email as invited and who made the link, signed out', async () => {
    const { token } = await inviteSomeone(url, ownerCookie, 'Bo@Example.com');

    expect(await lookUp(token)).toEqual({
      status: 200,
      body: { organizationName: 'Acme Docs', email: 'Bo@Example.com', inviterName: 'Ann Lee' },
    });
  });

  it('never spends the link: looking it up twice answers the same', async () => {
    const { token } = await inviteSomeone(url, ownerCookie, 'bo@example.com');
    await lookUp(token);

    expect((await lookUp(token)).status).toBe(200);
  });

  it('answers 404 invite_link_dead for a made-up token', async () => {
    expect(await lookUp('made-up-token')).toEqual({ status: 404, body: inviteLinkDead });
  });

  it('answers 404 invite_link_dead once the link is 7 days old', async () => {
    const { token } = await inviteSomeone(url, ownerCookie, 'bo@example.com');
    clock.set(new Date('2026-03-08T09:00:00.000Z'));

    expect(await lookUp(token)).toEqual({ status: 404, body: inviteLinkDead });
  });

  it('answers 400 validation_failed without a token', async () => {
    expect(await lookUp(undefined)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'token' }] },
    });
  });
});
