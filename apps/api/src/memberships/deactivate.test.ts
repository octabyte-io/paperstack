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

const forbidden = (code: string, detail: string) => ({
  status: 403,
  body: { type: 'about:blank', title: 'Forbidden', status: 403, code, detail },
});

const ownerProtected = forbidden('owner_protected', "The owner can't be deactivated.");
const ownMembership = forbidden('own_membership', "You can't deactivate yourself.");
const notAllowed = forbidden('not_allowed', "Your role doesn't allow this.");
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

describe('POST /api/v1/memberships/:id/deactivate', () => {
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

  /** Asks to deactivate membership `id` as the user signed in with `cookie`. */
  async function deactivate(id: string, cookie = ownerCookie): Promise<Answer> {
    const response = await fetch(`${url}/api/v1/memberships/${id}/deactivate`, {
      method: 'POST',
      headers: { cookie },
    });
    return { status: response.status, body: (await response.json()) as Answer['body'] };
  }

  /** The team list's row for membership `id`, as `GET /api/v1/memberships` shows it. */
  async function listed(id: string): Promise<Record<string, unknown> | undefined> {
    const response = await fetch(`${url}/api/v1/memberships`, { headers: { cookie: ownerCookie } });
    const page = (await response.json()) as { items: Record<string, unknown>[] };
    return page.items.find((item) => item.id === id);
  }

  const deactivatedAt = async (id: string) =>
    (
      await sql(
        `select to_char(deactivated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at
         from memberships where id = '${id}'`,
      )
    )[0]?.at ?? null;

  const addAdmin = (email = 'al@example.com') =>
    addPerson(database.getConnectionUri(), owner.organizationId, 'admin', {
      name: 'Al Kim',
      email,
    });

  it('deactivates a person at the clock time and answers their team-list row', async () => {
    clock.set(new Date('2026-03-05T12:00:00.000Z'));

    const answer = await deactivate(member.membershipId);

    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({
      ...(await listed(member.membershipId)),
      deactivatedAt: '2026-03-05T12:00:00.000Z',
    });
    expect(answer.body).toMatchObject({
      id: member.membershipId,
      name: 'Mo Diaz',
      role: 'member',
    });
    expect(await deactivatedAt(member.membershipId)).toBe('2026-03-05T12:00:00.000Z');
  });

  it('records membership.deactivated on the person with their role, once, and nothing for their ended sessions', async () => {
    await signIn(url, member);
    await sql(emptyAuditLogSql);
    await deactivate(member.membershipId);
    await deactivate(member.membershipId);

    expect(await recordedEntries(url, ownerCookie)).toEqual([
      {
        activity: 'membership.deactivated',
        subject: { kind: 'person', id: member.userId, name: 'Mo Diaz' },
        details: { role: 'member' },
      },
    ]);
  });

  it('answers a quiet 200 again, keeping the first date', async () => {
    clock.set(new Date('2026-03-05T12:00:00.000Z'));
    await deactivate(member.membershipId);
    clock.set(new Date('2026-03-06T12:00:00.000Z'));

    const answer = await deactivate(member.membershipId);

    expect(answer).toMatchObject({
      status: 200,
      body: { id: member.membershipId, deactivatedAt: '2026-03-05T12:00:00.000Z' },
    });
  });

  it("ends both of the person's sessions, leaves other people's alone, and refuses the old cookie", async () => {
    const first = await signIn(url, member);
    const second = await signIn(url, member);

    await deactivate(member.membershipId);

    const left = await sql(`select user_id::text as "userId" from sessions`);
    expect(left).toEqual([{ userId: owner.userId }]);
    for (const cookie of [first, second]) {
      const response = await fetch(`${url}/api/v1/me`, { headers: { cookie } });
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ code: 'not_signed_in' });
    }
    expect((await fetch(`${url}/api/v1/me`, { headers: { cookie: ownerCookie } })).status).toBe(
      200,
    );
  });

  it('keeps deactivated people listed in place, with deactivatedAt or null', async () => {
    const later = await addPerson(database.getConnectionUri(), owner.organizationId, 'viewer', {
      email: 'vi@example.com',
    });
    clock.set(new Date('2026-03-05T12:00:00.000Z'));
    await deactivate(member.membershipId);

    const response = await fetch(`${url}/api/v1/memberships`, { headers: { cookie: ownerCookie } });
    const page = (await response.json()) as { items: { id: string; deactivatedAt: unknown }[] };

    expect(page.items.map(({ id, deactivatedAt }) => ({ id, deactivatedAt }))).toEqual([
      { id: owner.membershipId, deactivatedAt: null },
      { id: member.membershipId, deactivatedAt: '2026-03-05T12:00:00.000Z' },
      { id: later.membershipId, deactivatedAt: null },
    ]);
  });

  it.each(['member', 'viewer'] as const)('refuses a %s with 403 not_allowed', async (role) => {
    const caller = await addPerson(database.getConnectionUri(), owner.organizationId, role, {
      email: 'cy@example.com',
    });
    const cookie = await signIn(url, caller);

    expect(await deactivate(member.membershipId, cookie)).toEqual(notAllowed);
    expect(await deactivate(owner.membershipId, cookie)).toEqual(notAllowed);
    expect(await deactivatedAt(member.membershipId)).toBeNull();
  });

  it("answers 404 membership_not_found for an unknown, another organization's or a malformed id", async () => {
    const [other] = await sql(
      `with organization as (insert into organizations (name) values ('Other Co') returning id),
            person as (insert into users (name, email) values ('Bo Chen', 'bo@other.example') returning id)
       insert into memberships (organization_id, user_id, role)
       select organization.id, person.id, 'member' from organization, person returning id::text`,
    );

    for (const id of ['01900000-0000-7000-8000-000000000000', String(other?.id), 'not-an-id']) {
      expect(await deactivate(id)).toMatchObject(membershipNotFound);
    }
    expect(await deactivatedAt(String(other?.id))).toBeNull();
  });

  it('refuses an Admin deactivating the owner with 403 owner_protected', async () => {
    const admin = await addAdmin();

    expect(await deactivate(owner.membershipId, await signIn(url, admin))).toEqual(ownerProtected);
    expect(await deactivatedAt(owner.membershipId)).toBeNull();
  });

  it('refuses the owner deactivating themself with 403 owner_protected', async () => {
    expect(await deactivate(owner.membershipId)).toEqual(ownerProtected);
  });

  it('refuses an Admin deactivating themself with 403 own_membership', async () => {
    const admin = await addAdmin();
    const cookie = await signIn(url, admin);

    expect(await deactivate(admin.membershipId, cookie)).toEqual(ownMembership);
    expect(await deactivatedAt(admin.membershipId)).toBeNull();
  });

  it('lets an Admin deactivate another Admin', async () => {
    const al = await addAdmin();
    const bea = await addAdmin('bea@example.com');

    const answer = await deactivate(bea.membershipId, await signIn(url, al));

    expect(answer).toMatchObject({ status: 200, body: { id: bea.membershipId, role: 'admin' } });
  });
});
