import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { inviteSomeone } from '../testing/invites.js';
import { addOwner, addPerson, deactivateMembership, signIn, signInAs } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

interface Page {
  status: number;
  body: { items: Record<string, unknown>[]; nextCursor: string | null } & Record<string, unknown>;
}

describe('GET /api/v1/users', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let cookie: string;
  const databaseUrl = () => database.getConnectionUri();

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(databaseUrl()), { createApp: swapProviders() });
    url = await api.getUrl();
  });

  beforeEach(async () => {
    await queryTestDatabase(databaseUrl(), emptyDatabaseSql);
    owner = await addOwner(databaseUrl());
    cookie = await signInAs(url, owner.email, owner.password);
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  /** Asks for one page of the user list; `query` is the raw query string. */
  async function list(query = '', as = cookie): Promise<Page> {
    const response = await fetch(`${url}/api/v1/users${query}`, { headers: { cookie: as } });
    return { status: response.status, body: (await response.json()) as Page['body'] };
  }

  const names = (page: Page) => page.body.items.map((item) => item.name);

  /** Adds a member named `name` to the owner's organization, with an email of their own. */
  const addNamed = (
    name: string,
    email = `${name.replace(/\W/gu, '-')}-${crypto.randomUUID()}@example.com`,
  ) => addPerson(databaseUrl(), owner.organizationId, 'member', { name, email });

  it('lists each active user of the organization by id, name, email and deactivated only', async () => {
    const mo = await addPerson(databaseUrl(), owner.organizationId, 'member');

    expect(await list()).toEqual({
      status: 200,
      body: {
        items: [
          { id: owner.userId, name: 'Ann Lee', email: owner.email, deactivated: false },
          { id: mo.userId, name: 'Mo Diaz', email: 'mo@example.com', deactivated: false },
        ],
        nextCursor: null,
      },
    });
  });

  it('leaves out deactivated users, people with only an invite and other organizations', async () => {
    const left = await addNamed('Lee Left');
    await deactivateMembership(databaseUrl(), left.membershipId);
    await inviteSomeone(url, cookie, 'invited@example.com');
    const [organization] = await queryTestDatabase(
      databaseUrl(),
      `insert into organizations (name) values ('Other Co') returning id::text`,
    );
    await addPerson(databaseUrl(), String(organization?.id), 'owner', {
      name: 'Bo Chen',
      email: 'bo@example.com',
    });

    expect(names(await list())).toEqual(['Ann Lee']);
  });

  it('adds deactivated users with deactivated=include, never invitees or other organizations', async () => {
    const left = await addNamed('Lee Left');
    await deactivateMembership(databaseUrl(), left.membershipId);
    const mo = await addPerson(databaseUrl(), owner.organizationId, 'member');
    await inviteSomeone(url, cookie, 'invited@example.com');
    const [organization] = await queryTestDatabase(
      databaseUrl(),
      `insert into organizations (name) values ('Other Co') returning id::text`,
    );
    await addPerson(databaseUrl(), String(organization?.id), 'owner', {
      name: 'Bo Chen',
      email: 'bo@example.com',
    });

    expect(await list('?deactivated=include')).toEqual({
      status: 200,
      body: {
        items: [
          { id: owner.userId, name: 'Ann Lee', email: owner.email, deactivated: false },
          { id: left.userId, name: 'Lee Left', email: left.email, deactivated: true },
          { id: mo.userId, name: 'Mo Diaz', email: 'mo@example.com', deactivated: false },
        ],
        nextCursor: null,
      },
    });
  });

  it('keeps q and paging the same with deactivated=include', async () => {
    await addNamed('Sara 1');
    const left = await addNamed('Sara 2');
    await deactivateMembership(databaseUrl(), left.membershipId);
    await addNamed('Other');
    await addNamed('Sara 3');

    const first = await list('?deactivated=include&q=sara&limit=2');
    const second = await list(
      `?deactivated=include&q=sara&limit=2&cursor=${String(first.body.nextCursor)}`,
    );

    expect([first.body.items, second.body.items]).toEqual([
      [
        expect.objectContaining({ name: 'Sara 1', deactivated: false }),
        expect.objectContaining({ name: 'Sara 2', deactivated: true }),
      ],
      [expect.objectContaining({ name: 'Sara 3', deactivated: false })],
    ]);
    expect(second.body.nextCursor).toBeNull();
  });

  it.each(['exclude', 'only', 'true', ''])('refuses deactivated=%s', async (value) => {
    expect(await list(`?deactivated=${value}`)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'deactivated' }] },
    });
  });

  it('orders users by name ignoring case, ties by id', async () => {
    await addNamed('Cy Park');
    const twins = [await addNamed('sam Ray'), await addNamed('Sam Ray')];
    await addNamed('bea Ito');

    const { body } = await list();

    expect(body.items.map((item) => item.name)).toEqual([
      'Ann Lee',
      'bea Ito',
      'Cy Park',
      expect.stringMatching(/^sam Ray$/iu),
      expect.stringMatching(/^sam Ray$/iu),
    ]);
    expect(body.items.slice(3).map((item) => item.id)).toEqual(
      twins.map((twin) => twin.userId).toSorted(),
    );
  });

  it('finds users whose name contains q, ignoring case and extra spaces, never by email', async () => {
    await addNamed('Sara Hill');
    await addNamed('Hassan Ali');
    await addNamed('Zed Ford', 'sara.hill@example.com');

    expect(names(await list('?q=SA'))).toEqual(['Hassan Ali', 'Sara Hill']);
    expect(names(await list('?q=%20%20sara%20%20%20hill%20'))).toEqual(['Sara Hill']);
    expect(names(await list('?q=example'))).toEqual([]);
    expect(names(await list('?q=50%25'))).toEqual([]);
  });

  it('refuses a q longer than a name can be', async () => {
    expect(await list(`?q=${'a'.repeat(101)}`)).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'q' }] },
    });
  });

  it('sends 50 users a page unless limit says otherwise, each user once across every page', async () => {
    await queryTestDatabase(
      databaseUrl(),
      `with people as (
         insert into users (name, email)
         select 'User ' || lpad(n::text, 3, '0'), 'user-' || n || '@example.com'
         from generate_series(1, 59) as n returning id
       )
       insert into memberships (organization_id, user_id, role)
       select $1, id, 'member' from people`,
      [owner.organizationId],
    );

    const first = await list();
    const second = await list(`?cursor=${String(first.body.nextCursor)}`);
    expect([first.body.items.length, second.body.items.length]).toEqual([50, 10]);
    expect(second.body.nextCursor).toBeNull();

    const walked: unknown[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const page: Page = await list(`?limit=7${cursor ? `&cursor=${cursor}` : ''}`);
      walked.push(...names(page));
      cursor = page.body.nextCursor;
    }
    expect(walked).toEqual(names(first).concat(names(second)));
    expect(new Set(walked).size).toBe(60);
  });

  it('keeps q while paging', async () => {
    await addNamed('Sara 1');
    await addNamed('Other');
    await addNamed('Sara 2');
    await addNamed('Sara 3');

    const first = await list('?q=sara&limit=2');
    const second = await list(`?q=sara&limit=2&cursor=${String(first.body.nextCursor)}`);

    expect([names(first), names(second)]).toEqual([['Sara 1', 'Sara 2'], ['Sara 3']]);
  });

  it('refuses a cursor it did not give out', async () => {
    expect(await list('?cursor=made-up')).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'cursor' }] },
    });
  });

  it.each(['admin', 'member', 'viewer'] as const)(
    'lists users for the %s role too',
    async (role) => {
      const person = await addPerson(databaseUrl(), owner.organizationId, role);

      expect(names(await list('', await signIn(url, person)))).toEqual(['Ann Lee', 'Mo Diaz']);
    },
  );
});
