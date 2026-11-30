import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, signIn, signInAs } from '../testing/users.js';
import { emptyDatabaseSql, recordedEntries } from '../testing/audit.js';

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

// The test api has no PUBLIC_URL and no SMTP_* settings: the link works without either.
describe('POST /api/v1/invites/:id/link (Copy invite link)', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let cookie: string;
  let inviteId: string;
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
    owner = await addOwner(database.getConnectionUri());
    cookie = await signInAs(url, owner.email, owner.password);
    const response = await fetch(`${url}/api/v1/invites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ email: 'bo@example.com' }),
    });
    inviteId = ((await response.json()) as { id: string }).id;
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  async function makeLink(
    id = inviteId,
    headers: Record<string, string> = {},
    as = cookie,
  ): Promise<Answer> {
    const response = await fetch(`${url}/api/v1/invites/${id}/link`, {
      method: 'POST',
      headers: { cookie: as, ...headers },
    });
    return { status: response.status, body: (await response.json()) as Answer['body'] };
  }

  const storedHash = async () => (await sql(`select link_hash from invites`))[0]?.link_hash;

  it('answers a link on the address the visitor used, whose hash is the one stored', async () => {
    clock.set(new Date('2026-03-05T12:00:00.000Z'));

    const answer = await makeLink(
      inviteId,
      { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'docs.acme.com' },
      // Over https the api reads the session from the `__Host-` cookie.
      `__Host-${cookie}`,
    );

    expect(answer).toEqual({
      status: 200,
      body: {
        link: expect.stringMatching(/^https:\/\/docs\.acme\.com\/invite#[\w-]{43}$/) as unknown,
        expiresAt: '2026-03-12T12:00:00.000Z',
      },
    });
    const token = String(answer.body.link).split('#')[1] ?? '';
    expect(await storedHash()).toBe(sha256(token));
  });

  it('records invite.link_made with the email and role, and nothing for an unknown invite', async () => {
    await makeLink();
    await makeLink('01900000-0000-7000-8000-000000000000');

    expect((await recordedEntries(url, cookie)).slice(0, 2)).toEqual([
      {
        activity: 'invite.link_made',
        subject: { kind: 'invite', id: inviteId, name: 'bo@example.com' },
        details: { email: 'bo@example.com', role: 'member' },
      },
      {
        activity: 'invite.sent',
        subject: { kind: 'invite', id: inviteId, name: 'bo@example.com' },
        details: { email: 'bo@example.com', role: 'member' },
      },
    ]);
  });

  it("uses the api's own address when no forwarded headers come with the request", async () => {
    const { body } = await makeLink();

    expect(String(body.link).startsWith(`${url}/invite#`)).toBe(true);
  });

  it('replaces the stored hash on every call, so only the newest link is live', async () => {
    const first = await makeLink();
    const second = await makeLink();

    expect(first.body.link).not.toBe(second.body.link);
    expect(await storedHash()).toBe(sha256(String(second.body.link).split('#')[1] ?? ''));
  });

  it('restarts the 7 days, bringing an expired invite back to pending', async () => {
    clock.set(new Date('2026-03-10T09:00:00.000Z'));

    await makeLink();
    const listed = await fetch(`${url}/api/v1/invites`, { headers: { cookie } });

    expect(await listed.json()).toMatchObject({
      items: [{ status: 'pending', expiresAt: '2026-03-17T09:00:00.000Z' }],
    });
  });

  it.each([
    ['an unknown id', '01890000-0000-7000-8000-000000000000'],
    ['a malformed id', 'not-an-id'],
  ])('answers 404 invite_not_found for %s', async (_, id) => {
    expect(await makeLink(id)).toEqual({
      status: 404,
      body: {
        type: 'about:blank',
        title: 'Not Found',
        status: 404,
        code: 'invite_not_found',
        detail: 'This invite does not exist any more.',
      },
    });
  });

  it("answers 404 invite_not_found for another organization's invite", async () => {
    await sql(`with organization as (insert into organizations (name) values ('Other Co') returning id)
      update invites set organization_id = organization.id from organization`);

    expect(await makeLink()).toMatchObject({ status: 404, body: { code: 'invite_not_found' } });
  });

  it('answers a Member 403 not_allowed and keeps the link', async () => {
    const before = await storedHash();
    const member = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');

    expect(await makeLink(inviteId, {}, await signIn(url, member))).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await storedHash()).toBe(before);
  });
});
