import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, signInAs } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

interface Invite {
  id: string;
  email: string;
  status: string;
  expiresAt: string;
}

interface Page {
  status: number;
  body: { items?: Invite[]; nextCursor?: string | null } & Record<string, unknown>;
}

describe('GET /api/v1/invites', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let cookie: string;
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
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  async function list(query = ''): Promise<Page> {
    const response = await fetch(`${url}/api/v1/invites${query}`, { headers: { cookie } });
    return { status: response.status, body: (await response.json()) as Page['body'] };
  }

  /** Invites `email` at `at`; answers the invite's id. */
  async function invite(email: string, at: string): Promise<string> {
    clock.set(new Date(at));
    const response = await fetch(`${url}/api/v1/invites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ email }),
    });
    expect(response.status).toBe(201);
    return ((await response.json()) as Invite).id;
  }

  /** Follows `nextCursor` from the first page to the last, answering every invite's email in order. */
  async function walk(limit: number): Promise<string[]> {
    const emails: string[] = [];
    let query = `?limit=${String(limit)}`;
    for (;;) {
      const { status, body } = await list(query);
      expect(status).toBe(200);
      emails.push(...(body.items ?? []).map((item) => item.email));
      if (body.nextCursor === null) return emails;
      query = `?limit=${String(limit)}&cursor=${String(body.nextCursor)}`;
    }
  }

  it('lists the invites newest first, walking the cursor to the end', async () => {
    await invite('a@example.com', '2026-03-01T09:00:00.000Z');
    await invite('b@example.com', '2026-03-02T09:00:00.000Z');
    await invite('c@example.com', '2026-03-03T09:00:00.000Z');
    await invite('d@example.com', '2026-03-03T09:00:00.000Z');
    await invite('e@example.com', '2026-03-04T09:00:00.000Z');

    expect(await walk(2)).toEqual([
      'e@example.com',
      'd@example.com',
      'c@example.com',
      'b@example.com',
      'a@example.com',
    ]);
  });

  it('lists an invite as expired once its 7 days are over, and keeps it listed', async () => {
    await invite('bo@example.com', '2026-03-01T09:00:00.000Z');

    clock.set(new Date('2026-03-08T08:59:59.999Z'));
    expect((await list()).body.items).toMatchObject([{ status: 'pending' }]);
    clock.set(new Date('2026-03-08T09:00:00.000Z'));
    expect((await list()).body.items).toMatchObject([
      { email: 'bo@example.com', status: 'expired', expiresAt: '2026-03-08T09:00:00.000Z' },
    ]);
  });

  it("never shows another organization's invites", async () => {
    await sql(
      `with organization as (insert into organizations (name) values ('Other Co') returning id),
            person as (insert into users (name, email) values ('Bo Chen', 'bo@other.example') returning id)
       insert into invites (organization_id, email, role, invited_by, link_hash, link_made_by, sent_at, expires_at)
       select organization.id, 'cy@other.example', 'member', person.id, md5('x'), person.id, now(), now() + interval '7 days'
       from organization, person`,
    );

    expect(await list()).toEqual({ status: 200, body: { items: [], nextCursor: null } });
  });

  it('answers 400 validation_failed for a limit over 100', async () => {
    expect(await list('?limit=101')).toMatchObject({
      status: 400,
      body: { code: 'validation_failed', errors: [{ field: 'limit' }] },
    });
  });
});
