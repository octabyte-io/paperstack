import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { lookUpResetLink, makeTestResetLink, resetLinkDead } from '../testing/password-resets.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, deactivateMembership } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

const minutes = (count: number) => count * 60 * 1000;

// Email isn't set up here: looking a link up works all the same.
describe('POST /api/v1/password-resets/lookup', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  const clock = new TestClock();
  const lookUp = (token: unknown) => lookUpResetLink(url, token);
  const makeLink = (userId: string) =>
    makeTestResetLink(database.getConnectionUri(), userId, clock.now());

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    url = await api.getUrl();
  });

  beforeEach(async () => {
    clock.set(new Date('2026-05-04T10:00:00.000Z'));
    await queryTestDatabase(database.getConnectionUri(), emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it("answers a live link's email, as the user typed it", async () => {
    const token = await makeLink(owner.userId);

    expect(await lookUp(token)).toEqual({
      status: 200,
      retryAfter: null,
      body: { email: 'Ann@Example.com' },
    });
  });

  it('never spends the link: looking it up twice answers the same', async () => {
    const token = await makeLink(owner.userId);
    await lookUp(token);

    expect((await lookUp(token)).status).toBe(200);
  });

  it('answers 404 reset_link_dead for a made-up token', async () => {
    expect(await lookUp('made-up-token')).toEqual(resetLinkDead);
  });

  it('answers 404 reset_link_dead once the link is 1 hour old', async () => {
    const token = await makeLink(owner.userId);
    clock.set(new Date(clock.now().getTime() + minutes(59)));
    expect((await lookUp(token)).status).toBe(200);

    clock.set(new Date(clock.now().getTime() + minutes(1)));
    expect(await lookUp(token)).toEqual(resetLinkDead);
  });

  it('answers 404 reset_link_dead for a link a newer one replaced', async () => {
    const older = await makeLink(owner.userId);
    const newer = await makeLink(owner.userId);

    expect(await lookUp(older)).toEqual(resetLinkDead);
    expect((await lookUp(newer)).status).toBe(200);
  });

  it('answers 404 reset_link_dead once its user is deactivated', async () => {
    const mo = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
    const token = await makeLink(mo.userId);
    await deactivateMembership(database.getConnectionUri(), mo.membershipId);

    expect(await lookUp(token)).toEqual(resetLinkDead);
  });

  it('answers 400 validation_failed without a token, or with extra fields', async () => {
    expect((await lookUp(undefined)).body).toMatchObject({ code: 'validation_failed' });
    const extra = await fetch(`${url}/api/v1/password-resets/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'abc', extra: 1 }),
    });
    expect(extra.status).toBe(400);
  });

  it('refuses a cross-site request with 403 csrf_rejected', async () => {
    const response = await fetch(`${url}/api/v1/password-resets/lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ token: await makeLink(owner.userId) }),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'csrf_rejected' });
  });
});
