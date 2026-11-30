import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, signIn } from '../testing/users.js';
import { emptyAuditLogSql, emptyDatabaseSql, recordedEntries } from '../testing/audit.js';

const notAllowed = {
  status: 403,
  body: {
    type: 'about:blank',
    title: 'Forbidden',
    status: 403,
    code: 'not_allowed',
    detail: "Your role doesn't allow this.",
  },
};
const membershipNotFound = {
  status: 404,
  body: {
    title: 'Not Found',
    code: 'membership_not_found',
    detail: 'No such membership on the team.',
  },
};

interface Answer {
  status: number;
  body: Record<string, unknown>;
}

describe('POST /api/v1/memberships/:id/reactivate', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let ownerCookie: string;
  let member: Awaited<ReturnType<typeof addPerson>>;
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
    ownerCookie = await signIn(url, owner);
    // The owner signing in is no part of what the tests record.
    await sql(emptyAuditLogSql);
    member = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  /** Asks for `action` (deactivate or reactivate) on membership `id` as the user signed in with `cookie`. */
  async function act(
    action: 'deactivate' | 'reactivate',
    id: string,
    cookie = ownerCookie,
  ): Promise<Answer> {
    const response = await fetch(`${url}/api/v1/memberships/${id}/${action}`, {
      method: 'POST',
      headers: { cookie },
    });
    return { status: response.status, body: (await response.json()) as Answer['body'] };
  }

  const reactivate = (id: string, cookie?: string) => act('reactivate', id, cookie);

  /** The team list's row for membership `id`, as `GET /api/v1/memberships` shows it. */
  async function listed(id: string): Promise<Record<string, unknown> | undefined> {
    const response = await fetch(`${url}/api/v1/memberships`, { headers: { cookie: ownerCookie } });
    const page = (await response.json()) as { items: Record<string, unknown>[] };
    return page.items.find((item) => item.id === id);
  }

  const isDeactivated = async (id: string) =>
    (await sql(`select deactivated_at is not null as off from memberships where id = '${id}'`))[0]
      ?.off;

  it('reactivates a deactivated person and answers their team-list row', async () => {
    await act('deactivate', member.membershipId);

    const answer = await reactivate(member.membershipId);

    expect(answer.status).toBe(200);
    expect(answer.body).toEqual(await listed(member.membershipId));
    expect(answer.body).toMatchObject({
      id: member.membershipId,
      name: 'Mo Diaz',
      role: 'member',
      deactivatedAt: null,
    });
    expect(await isDeactivated(member.membershipId)).toBe(false);
  });

  it('records membership.reactivated on the person with their role, and nothing when already active', async () => {
    await reactivate(member.membershipId);
    await act('deactivate', member.membershipId);
    await reactivate(member.membershipId);
    await reactivate(member.membershipId);
    await reactivate(owner.membershipId);

    expect(await recordedEntries(url, ownerCookie)).toEqual([
      {
        activity: 'membership.reactivated',
        subject: { kind: 'person', id: member.userId, name: 'Mo Diaz' },
        details: { role: 'member' },
      },
      {
        activity: 'membership.deactivated',
        subject: { kind: 'person', id: member.userId, name: 'Mo Diaz' },
        details: { role: 'member' },
      },
    ]);
  });

  it('answers a quiet 200 again, and for someone never deactivated', async () => {
    await act('deactivate', member.membershipId);
    await reactivate(member.membershipId);

    expect(await reactivate(member.membershipId)).toMatchObject({
      status: 200,
      body: { id: member.membershipId, deactivatedAt: null },
    });
  });

  it('answers a quiet 200 that changes nothing for the owner and for yourself', async () => {
    const admin = await addPerson(database.getConnectionUri(), owner.organizationId, 'admin', {
      name: 'Al Kim',
      email: 'al@example.com',
    });

    expect(await reactivate(owner.membershipId)).toMatchObject({
      status: 200,
      body: { id: owner.membershipId, role: 'owner', deactivatedAt: null },
    });
    expect(await reactivate(admin.membershipId, await signIn(url, admin))).toMatchObject({
      status: 200,
      body: { id: admin.membershipId, role: 'admin', deactivatedAt: null },
    });
  });

  it('lets the reactivated person sign in with the same password and role, but keeps the old cookie refused', async () => {
    const admin = await addPerson(database.getConnectionUri(), owner.organizationId, 'admin', {
      name: 'Al Kim',
      email: 'al@example.com',
    });
    const oldCookie = await signIn(url, admin);
    await act('deactivate', admin.membershipId);

    await reactivate(admin.membershipId);

    const old = await fetch(`${url}/api/v1/me`, { headers: { cookie: oldCookie } });
    expect(old.status).toBe(401);
    const fresh = await fetch(`${url}/api/v1/me`, {
      headers: { cookie: await signIn(url, admin) },
    });
    expect(fresh.status).toBe(200);
    expect(await fresh.json()).toMatchObject({
      membership: { id: admin.membershipId, role: 'admin' },
    });
  });

  it.each(['member', 'viewer'] as const)('refuses a %s with 403 not_allowed', async (role) => {
    await act('deactivate', member.membershipId);
    const caller = await addPerson(database.getConnectionUri(), owner.organizationId, role, {
      email: 'cy@example.com',
    });
    const cookie = await signIn(url, caller);

    expect(await reactivate(member.membershipId, cookie)).toEqual(notAllowed);
    expect(await reactivate(owner.membershipId, cookie)).toEqual(notAllowed);
    expect(await isDeactivated(member.membershipId)).toBe(true);
  });

  it("answers 404 membership_not_found for an unknown, another organization's or a malformed id", async () => {
    const [other] = await sql(
      `with organization as (insert into organizations (name) values ('Other Co') returning id),
            person as (insert into users (name, email) values ('Bo Chen', 'bo@other.example') returning id)
       insert into memberships (organization_id, user_id, role, deactivated_at)
       select organization.id, person.id, 'member', now() from organization, person returning id::text`,
    );

    for (const id of ['01900000-0000-7000-8000-000000000000', String(other?.id), 'not-an-id']) {
      expect(await reactivate(id)).toMatchObject(membershipNotFound);
    }
    expect(await isDeactivated(String(other?.id))).toBe(true);
  });
});
