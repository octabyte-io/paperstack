import { realPdf } from '@paperstack/config/test-files';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { callApi } from '../testing/folder-access.js';
import { TestClock } from '../testing/test-clock.js';
import { filePart, multipart } from '../testing/upload-harness.js';
import { addOwner, addPerson, deactivateMembership, signIn } from '../testing/users.js';
import { emptyAuditLogSql, emptyDatabaseSql, recordedEntries } from '../testing/audit.js';

const problem = (status: number, code: string, detail: string) => ({
  status,
  body: { type: 'about:blank', title: 'Forbidden', status, code, detail },
});

const ownerProtected = problem(403, 'owner_protected', "The owner's role can't be changed.");
const ownRole = problem(403, 'own_role', "You can't change your own role.");
const notAllowed = problem(403, 'not_allowed', "Your role doesn't allow this.");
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

describe('PATCH /api/v1/memberships/:id (change a role)', () => {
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

  /** Asks to change membership `id`'s role, sending `body` as JSON, as the user signed in with `cookie`. */
  async function changeRole(id: string, body: unknown, cookie = ownerCookie): Promise<Answer> {
    const response = await fetch(`${url}/api/v1/memberships/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Answer['body'] };
  }

  const storedRole = async (id: string) =>
    (await sql(`select role from memberships where id = '${id}'`))[0]?.role;

  it("changes a membership's role and answers their id and new role, stamping the change time", async () => {
    clock.set(new Date('2026-03-05T12:00:00.000Z'));

    const answer = await changeRole(member.membershipId, { role: 'viewer' });

    expect(answer).toEqual({ status: 200, body: { id: member.membershipId, role: 'viewer' } });
    expect(await storedRole(member.membershipId)).toBe('viewer');
    const [row] = await sql(
      `select updated_at = '2026-03-05T12:00:00Z'::timestamptz as stamped from memberships
       where id = '${member.membershipId}'`,
    );
    expect(row?.stamped).toBe(true);
  });

  it('answers 200 again when the membership already has the role', async () => {
    await changeRole(member.membershipId, { role: 'admin' });

    const answer = await changeRole(member.membershipId, { role: 'admin' });

    expect(answer).toEqual({ status: 200, body: { id: member.membershipId, role: 'admin' } });
  });

  it('records membership.role_changed on the person with the old and new role, and nothing for the same role again', async () => {
    await changeRole(member.membershipId, { role: 'admin' });
    await changeRole(member.membershipId, { role: 'admin' });
    await changeRole(owner.membershipId, { role: 'admin' });

    expect(await recordedEntries(url, ownerCookie)).toEqual([
      {
        activity: 'membership.role_changed',
        subject: { kind: 'person', id: member.userId, name: 'Mo Diaz' },
        details: { role: { from: 'member', to: 'admin' } },
      },
    ]);
  });

  it.each([
    ['the owner role', { role: 'owner' }],
    ['an unknown role', { role: 'boss' }],
    ['no role', {}],
    ['an extra field', { role: 'viewer', name: 'Mo' }],
  ])('refuses %s with 400 validation_failed', async (_, body) => {
    const answer = await changeRole(member.membershipId, body);

    expect(answer).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
    expect(await storedRole(member.membershipId)).toBe('member');
  });

  it("answers 404 membership_not_found for an unknown, another organization's or a malformed id", async () => {
    const [other] = await sql(
      `with organization as (insert into organizations (name) values ('Other Co') returning id),
            person as (insert into users (name, email) values ('Bo Chen', 'bo@other.example') returning id)
       insert into memberships (organization_id, user_id, role)
       select organization.id, person.id, 'member' from organization, person returning id::text`,
    );

    for (const id of ['01900000-0000-7000-8000-000000000000', String(other?.id), 'not-an-id']) {
      expect(await changeRole(id, { role: 'viewer' })).toMatchObject(membershipNotFound);
    }
    expect(await storedRole(String(other?.id))).toBe('member');
  });

  it("refuses an Admin changing the owner's role with 403 owner_protected", async () => {
    const admin = await addPerson(database.getConnectionUri(), owner.organizationId, 'admin', {
      email: 'al@example.com',
    });

    const answer = await changeRole(
      owner.membershipId,
      { role: 'admin' },
      await signIn(url, admin),
    );

    expect(answer).toEqual(ownerProtected);
    expect(await storedRole(owner.membershipId)).toBe('owner');
  });

  it('refuses the owner changing their own role with 403 owner_protected', async () => {
    expect(await changeRole(owner.membershipId, { role: 'admin' })).toEqual(ownerProtected);
  });

  it('refuses an Admin changing their own role with 403 own_role', async () => {
    const admin = await addPerson(database.getConnectionUri(), owner.organizationId, 'admin', {
      email: 'al@example.com',
    });

    const answer = await changeRole(
      admin.membershipId,
      { role: 'viewer' },
      await signIn(url, admin),
    );

    expect(answer).toEqual(ownRole);
    expect(await storedRole(admin.membershipId)).toBe('admin');
  });

  it("lets an Admin change another Admin's role", async () => {
    const admin = await addPerson(database.getConnectionUri(), owner.organizationId, 'admin', {
      email: 'al@example.com',
    });
    const other = await addPerson(database.getConnectionUri(), owner.organizationId, 'admin', {
      email: 'bea@example.com',
    });

    const answer = await changeRole(
      other.membershipId,
      { role: 'member' },
      await signIn(url, admin),
    );

    expect(answer).toEqual({ status: 200, body: { id: other.membershipId, role: 'member' } });
  });

  it("changes a deactivated membership's role, kept for when they are reactivated", async () => {
    await deactivateMembership(database.getConnectionUri(), member.membershipId);

    const answer = await changeRole(member.membershipId, { role: 'viewer' });

    expect(answer).toEqual({ status: 200, body: { id: member.membershipId, role: 'viewer' } });
    const [row] = await sql(
      `select role, deactivated_at is not null as deactivated from memberships
       where id = '${member.membershipId}'`,
    );
    expect(row).toEqual({ role: 'viewer', deactivated: true });
  });

  it.each(['member', 'viewer'] as const)('refuses a %s with 403 not_allowed', async (role) => {
    const caller = await addPerson(database.getConnectionUri(), owner.organizationId, role, {
      email: 'cy@example.com',
    });

    const answer = await changeRole(
      member.membershipId,
      { role: 'viewer' },
      await signIn(url, caller),
    );

    expect(answer).toEqual(notAllowed);
    expect(await storedRole(member.membershipId)).toBe('member');
  });

  it('applies on the very next request: a Viewer made a Member can upload on the same session', async () => {
    const viewer = await addPerson(database.getConnectionUri(), owner.organizationId, 'viewer', {
      email: 'vi@example.com',
    });
    const viewerCookie = await signIn(url, viewer);
    const upload = async () => {
      const { body, contentType } = multipart([filePart('Lease.pdf', realPdf(100))]);
      const response = await fetch(`${url}/api/v1/documents`, {
        method: 'POST',
        headers: { cookie: viewerCookie, 'content-type': contentType },
        body,
      });
      return response.status;
    };
    expect(await upload()).toBe(403);

    await changeRole(viewer.membershipId, { role: 'member' });

    expect(await upload()).toBe(201);
  });

  describe('a folder level saved above the role', () => {
    let clients: string;
    let memberCookie: string;
    const call = (cookie: string, method: string, path: string, body?: unknown) =>
      callApi(url, cookie, method, path, body);
    const levelInClients = async () => {
      const { items } = JSON.parse((await call(memberCookie, 'GET', '/api/v1/folders')).text) as {
        items: { id: string; level: string }[];
      };
      return items.find(({ id }) => id === clients)?.level;
    };
    const savedLevel = async () =>
      (
        await sql(`select level from folder_people where membership_id = '${member.membershipId}'`)
      )[0]?.level;

    beforeEach(async () => {
      const made = await call(ownerCookie, 'POST', '/api/v1/folders', {
        name: 'Clients',
        parentId: null,
      });
      clients = (JSON.parse(made.text) as { id: string }).id;
      await call(ownerCookie, 'PUT', `/api/v1/folders/${clients}/access/people/${member.userId}`, {
        level: 'manage',
      });
      memberCookie = await signIn(url, member);
    });

    it('drops a Member at Manage access made Viewer to Download, and gives it back when made Member again', async () => {
      expect(await levelInClients()).toBe('manage');

      await changeRole(member.membershipId, { role: 'viewer' });
      expect(await levelInClients()).toBe('download');
      expect(await savedLevel()).toBe('manage');

      await changeRole(member.membershipId, { role: 'member' });
      expect(await levelInClients()).toBe('manage');
      expect((await call(memberCookie, 'GET', `/api/v1/folders/${clients}/access`)).status).toBe(
        200,
      );
    });

    it('keeps saved levels through a deactivation', async () => {
      const deactivate = (path: string) =>
        call(ownerCookie, 'POST', `/api/v1/memberships/${member.membershipId}/${path}`);

      expect((await deactivate('deactivate')).status).toBe(200);
      expect(await savedLevel()).toBe('manage');
      expect((await deactivate('reactivate')).status).toBe(200);

      memberCookie = await signIn(url, member);
      expect(await levelInClients()).toBe('manage');
    });
  });

  it('has the database refuse a second owner in one organization', async () => {
    await expect(
      sql(`update memberships set role = 'owner' where id = '${member.membershipId}'`),
    ).rejects.toThrow(/memberships_one_owner/);
  });
});
