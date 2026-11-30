import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { addPerson, addOwner, signInAs } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

interface Person {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  joinedAt: string;
  lastSignedInAt: string | null;
  deactivatedAt: string | null;
}

interface Page {
  status: number;
  body: { items?: Person[]; nextCursor?: string | null } & Record<string, unknown>;
}

describe('GET /api/v1/memberships', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let cookie: string;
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
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  /** Asks for one page of the people list; `query` is the raw query string. */
  async function list(query = '', as = cookie): Promise<Page> {
    const response = await fetch(`${url}/api/v1/memberships${query}`, { headers: { cookie: as } });
    return { status: response.status, body: (await response.json()) as Page['body'] };
  }

  /** Adds `count` members to the owner's organization, all joined at `joinedAt`; answers their membership ids. */
  async function addMembers(count: number, joinedAt: string): Promise<string[]> {
    const rows = await sql(
      `with people as (
         insert into users (name, email)
         select 'Person ' || n, 'person-' || n || '-' || md5(random()::text) || '@example.com'
         from generate_series(1, ${String(count)}) as n
         returning id
       )
       insert into memberships (organization_id, user_id, role, created_at)
       select '${owner.organizationId}', id, 'member', '${joinedAt}'::timestamptz from people
       returning id::text`,
    );
    return rows.map((row) => String(row.id));
  }

  /** Follows `nextCursor` from the first page to the last, answering every membership id in order. */
  async function walk(limit: number): Promise<string[]> {
    const ids: string[] = [];
    let query = `?limit=${String(limit)}`;
    for (;;) {
      const { status, body } = await list(query);
      expect(status).toBe(200);
      ids.push(...(body.items ?? []).map((item) => item.id));
      if (body.nextCursor === null) return ids;
      query = `?limit=${String(limit)}&cursor=${String(body.nextCursor)}`;
    }
  }

  it("never shows anyone's verified state, only /me and sign-in tell you your own", async () => {
    await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
    await sql(`update users set verified_at = now() where id <> '${owner.userId}'`);

    const page = await list();

    expect(page.status).toBe(200);
    expect(page.body.items).toHaveLength(2);
    for (const item of page.body.items ?? []) {
      expect(Object.keys(item)).not.toContain('emailVerified');
      expect(JSON.stringify(item)).not.toMatch(/verif/i);
    }
  });

  it('lists the owner first, then the people who joined later, with what the Team page shows', async () => {
    const member = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
    const [joined] = await sql(
      `select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as owner,
              (select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
               from memberships where id = '${member.membershipId}') as member,
              (select to_char(last_signed_in_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
               from users where id = '${owner.userId}') as signed_in
       from memberships where id = '${owner.membershipId}'`,
    );

    const page = await list();

    expect(page).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: owner.membershipId,
            userId: owner.userId,
            name: 'Ann Lee',
            email: 'Ann@Example.com',
            role: 'owner',
            joinedAt: joined?.owner,
            lastSignedInAt: joined?.signed_in,
            deactivatedAt: null,
          },
          {
            id: member.membershipId,
            userId: member.userId,
            name: 'Mo Diaz',
            email: 'mo@example.com',
            role: 'member',
            joinedAt: joined?.member,
            lastSignedInAt: null,
            deactivatedAt: null,
          },
        ],
        nextCursor: null,
      },
    });
  });

  it('breaks a tie on the joining time by id, lowest first', async () => {
    const tied = await addMembers(3, '2030-01-01T09:00:00Z');

    const { body } = await list();

    expect(body.items?.map((item) => item.id)).toEqual([owner.membershipId, ...tied.sort()]);
  });

  it('sends 50 people a page unless asked, and at most 100', async () => {
    await addMembers(120, '2030-01-01T09:00:00Z');

    expect((await list()).body.items).toHaveLength(50);
    expect((await list('?limit=100')).body.items).toHaveLength(100);
    expect((await list('?limit=7')).body.items).toHaveLength(7);
    expect(await list('?limit=101')).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'limit' }] },
    });
  });

  it('walks the cursor to null, showing everyone exactly once, oldest joined first', async () => {
    const later = await addMembers(3, '2030-01-02T09:00:00Z');
    const earlier = await addMembers(4, '2030-01-01T09:00:00.000001Z');

    expect(await walk(2)).toEqual([owner.membershipId, ...earlier.sort(), ...later.sort()]);
  });

  it('answers 400 validation_failed on cursor for a tampered cursor', async () => {
    await addMembers(3, '2030-01-01T09:00:00Z');
    const cursor = String((await list('?limit=1')).body.nextCursor);
    const tampered = `${cursor.slice(0, 10)}${cursor[10] === 'A' ? 'B' : 'A'}${cursor.slice(11)}`;

    expect(await list(`?cursor=${tampered}`)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'cursor' }] },
    });
  });

  it("never shows another organization's people", async () => {
    await sql(
      `with organization as (insert into organizations (name) values ('Other Co') returning id),
            person as (insert into users (name, email) values ('Bo Chen', 'bo@other.example') returning id)
       insert into memberships (organization_id, user_id, role)
       select organization.id, person.id, 'owner' from organization, person`,
    );

    expect(await walk(1)).toEqual([owner.membershipId]);
  });

  it('answers a Member 403 not_allowed, never naming the action or role', async () => {
    const member = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');

    const page = await list('', await signInAs(url, member.email, member.password));

    expect(page).toEqual({
      status: 403,
      body: {
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        code: 'not_allowed',
        detail: "Your role doesn't allow this.",
      },
    });
  });

  it('answers 401 not_signed_in without a session', async () => {
    expect(await list('', '')).toMatchObject({ status: 401, body: { code: 'not_signed_in' } });
  });
});
