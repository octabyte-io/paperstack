import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { inviteLinkDead, inviteSomeone } from '../testing/invites.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { addOwner, addPerson, signIn, signInAs } from '../testing/users.js';
import { emptyDatabaseSql, recordedEntries } from '../testing/audit.js';

const inviteNotFound = {
  type: 'about:blank',
  title: 'Not Found',
  status: 404,
  code: 'invite_not_found',
  detail: 'This invite does not exist any more.',
};

describe('DELETE /api/v1/invites/:id (Cancel)', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let cookie: string;
  let invite: { id: string; token: string };
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()), { createApp: swapProviders() });
    url = await api.getUrl();
  });

  beforeEach(async () => {
    await sql(emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
    cookie = await signInAs(url, owner.email, owner.password);
    invite = await inviteSomeone(url, cookie, 'bo@example.com');
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  async function cancel(id = invite.id, as = cookie) {
    const response = await fetch(`${url}/api/v1/invites/${id}`, {
      method: 'DELETE',
      headers: { cookie: as },
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : undefined };
  }

  async function post(path: string, body: Record<string, unknown>, as?: string) {
    const response = await fetch(`${url}/api/v1/invites/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(as && { cookie: as }) },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  it('answers 204 and the invite is no longer listed', async () => {
    expect(await cancel()).toEqual({ status: 204, body: undefined });

    const listed = await fetch(`${url}/api/v1/invites`, { headers: { cookie } });
    expect(await listed.json()).toMatchObject({ items: [] });
  });

  it('records invite.cancelled with the email and role, once', async () => {
    await sql(`update invites set role = 'viewer'`);
    await cancel();
    await cancel();

    expect((await recordedEntries(url, cookie)).slice(0, 2)).toEqual([
      {
        activity: 'invite.cancelled',
        subject: { kind: 'invite', id: invite.id, name: 'bo@example.com' },
        details: { email: 'bo@example.com', role: 'viewer' },
      },
      {
        activity: 'invite.link_made',
        subject: { kind: 'invite', id: invite.id, name: 'bo@example.com' },
        details: { email: 'bo@example.com', role: 'member' },
      },
    ]);
  });

  it("kills the invite's link for lookup and accept", async () => {
    await cancel();

    expect(await post('lookup', { token: invite.token })).toEqual({
      status: 404,
      body: inviteLinkDead,
    });
    expect(
      await post('accept', {
        token: invite.token,
        name: 'Bo Park',
        password: 'paper boats float well',
      }),
    ).toEqual({ status: 404, body: inviteLinkDead });
  });

  it.each([
    ['an unknown id', '01890000-0000-7000-8000-000000000000'],
    ['a malformed id', 'not-an-id'],
  ])('answers 404 invite_not_found for %s', async (_, id) => {
    expect(await cancel(id)).toEqual({ status: 404, body: inviteNotFound });
  });

  it('answers 404 invite_not_found when cancelled twice, and for Copy invite link afterwards', async () => {
    await cancel();

    expect(await cancel()).toEqual({ status: 404, body: inviteNotFound });
    expect(await post(`${invite.id}/link`, {}, cookie)).toEqual({
      status: 404,
      body: inviteNotFound,
    });
  });

  it("answers 404 invite_not_found for another organization's invite and keeps it", async () => {
    await sql(`with organization as (insert into organizations (name) values ('Other Co') returning id)
      update invites set organization_id = organization.id from organization`);

    expect(await cancel()).toEqual({ status: 404, body: inviteNotFound });
    expect(await sql('select id from invites')).toHaveLength(1);
  });

  it('answers a Member 403 not_allowed and keeps the invite', async () => {
    const member = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');

    expect(await cancel(invite.id, await signIn(url, member))).toMatchObject({
      status: 403,
      body: { code: 'not_allowed' },
    });
    expect(await post('lookup', { token: invite.token })).toMatchObject({ status: 200 });
  });
});
