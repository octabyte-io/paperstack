import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

const firefoxOnLinux = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
const chromeOnWindows =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const signInTime = new Date('2026-05-04T10:00:00.000Z');

interface Row {
  id: string;
  current: boolean;
  browser: string | null;
  os: string | null;
  ip: string | null;
  signedInAt: string;
  lastActiveAt: string;
}

interface Page {
  status: number;
  text: string;
  body: { items: Row[]; nextCursor: string | null } & Record<string, unknown>;
}

describe('GET /api/v1/sessions (the browsers you are signed in on)', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  const clock = new TestClock();
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  /** Signs the owner in from a browser with this user agent; answers the cookie (`name=value`). */
  async function signIn(userAgent = firefoxOnLinux): Promise<string> {
    const response = await fetch(`${await api.getUrl()}/api/v1/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': userAgent },
      body: JSON.stringify({ email: owner.email, password: owner.password }),
    });
    expect(response.status).toBe(200);
    return response.headers.getSetCookie()[0]?.split(';')[0] ?? '';
  }

  /** Asks for one page of the list; `query` is the raw query string. */
  async function list(cookie: string | undefined, query = ''): Promise<Page> {
    const response = await fetch(`${await api.getUrl()}/api/v1/sessions${query}`, {
      headers: cookie ? { cookie } : {},
    });
    const text = await response.text();
    return { status: response.status, text, body: JSON.parse(text) as Page['body'] };
  }

  /** The id of the session a cookie (`name=value`) belongs to. */
  async function currentId(cookie: string): Promise<string> {
    const hash = createHash('sha256')
      .update(cookie.split('=')[1] ?? '')
      .digest('hex');
    const [row] = await sql(`select id::text from sessions where token_hash = '${hash}'`);
    return String(row?.id);
  }

  /** The id of the session the owner signed in with last. */
  async function newestSessionId(): Promise<string> {
    const [row] = await sql(
      `select id::text from sessions order by created_at desc, id desc limit 1`,
    );
    return String(row?.id);
  }

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
  });

  beforeEach(async () => {
    clock.set(signInTime);
    await sql(emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('lists the asking browser as the current one, with names read from its user agent', async () => {
    const cookie = await signIn(firefoxOnLinux);
    const id = await newestSessionId();

    const page = await list(cookie);

    expect(page.status).toBe(200);
    expect(page.body).toEqual({
      items: [
        {
          id,
          current: true,
          browser: 'Firefox',
          os: 'Linux',
          ip: expect.any(String) as string,
          signedInAt: signInTime.toISOString(),
          lastActiveAt: signInTime.toISOString(),
        },
      ],
      nextCursor: null,
    });
  });

  it("leaves out other users' sessions and ended ones", async () => {
    const cookie = await signIn();
    await signIn(chromeOnWindows);
    const otherId = await newestSessionId();
    await signIn(chromeOnWindows);
    const expiredId = await newestSessionId();
    await sql(
      `update sessions set expires_at = '${signInTime.toISOString()}' where id = '${expiredId}'`,
    );
    const [bob] = await sql(
      `insert into users (name, email) values ('Bob Ray', 'bob@example.com') returning id::text`,
    );
    await sql(
      `insert into sessions (token_hash, user_id, created_at, last_seen_at, expires_at)
       values ('bob', '${String(bob?.id)}', now(), now(), now() + interval '1 day')`,
    );

    const page = await list(cookie);

    expect(page.body.items.map((row) => [row.current, row.id])).toEqual([
      [true, expect.any(String)],
      [false, otherId],
    ]);
  });

  it('puts this browser first, then the others by last active, then by sign-in', async () => {
    const ids: string[] = [];
    for (let n = 0; n < 4; n++) {
      await signIn(chromeOnWindows);
      ids.push(await newestSessionId());
    }
    const cookie = await signIn();
    const [a, b, c, d] = ids;
    // This browser was active longest ago, yet still leads.
    await sql(`update sessions set last_seen_at = '2026-05-01T00:00:00Z'`);
    await sql(
      `update sessions set last_seen_at = '2026-05-03T00:00:00Z' where id = '${String(c)}'`,
    );
    await sql(
      `update sessions set last_seen_at = '2026-05-02T00:00:00Z' where id in ('${String(a)}', '${String(b)}')`,
    );
    await sql(`update sessions set created_at = '2026-04-20T00:00:00Z' where id = '${String(a)}'`);
    await sql(`update sessions set created_at = '2026-04-25T00:00:00Z' where id = '${String(b)}'`);

    const page = await list(cookie);

    expect(page.body.items.map((row) => row.id)).toEqual([await currentId(cookie), c, b, a, d]);
  });

  it('answers null names for an empty, missing or unknown user agent', async () => {
    const cookie = await signIn('curl/8.11.1');
    await signIn(chromeOnWindows);
    const emptyId = await newestSessionId();
    await sql(`update sessions set user_agent = '' where id = '${emptyId}'`);
    await signIn(chromeOnWindows);
    await sql(`update sessions set user_agent = null where id = '${await newestSessionId()}'`);

    const page = await list(cookie);

    expect(page.body.items.map(({ browser, os }) => ({ browser, os }))).toEqual([
      { browser: null, os: null },
      { browser: null, os: null },
      { browser: null, os: null },
    ]);
  });

  it('reads another browser as Chrome on Windows', async () => {
    const cookie = await signIn();
    clock.set(new Date(signInTime.getTime() + 1000));
    await signIn(chromeOnWindows);

    const page = await list(cookie);

    expect(page.body.items[1]).toMatchObject({ current: false, browser: 'Chrome', os: 'Windows' });
  });

  it('never sends the raw user agent or the token hash', async () => {
    const cookie = await signIn(firefoxOnLinux);
    const [row] = await sql(`select token_hash from sessions`);

    const page = await list(cookie);

    expect(page.text).not.toContain('Gecko');
    expect(page.text).not.toContain(String(row?.token_hash));
    expect(page.text).not.toContain(cookie.split('=')[1]);
  });

  describe('paging', () => {
    /**
     * Signs in from this browser, and puts `count` other sessions of the owner, active a second
     * apart, straight into the database; answers this browser's cookie.
     */
    async function signInMany(count: number): Promise<string> {
      const cookie = await signIn();
      await sql(
        `insert into sessions (token_hash, user_id, created_at, last_seen_at, expires_at)
         select 'other ' || n, '${owner.userId}', now(), now() - n * interval '1 second',
                now() + interval '1 day'
         from generate_series(1, ${String(count)}) as n`,
      );
      return cookie;
    }

    /** Every id the list gives, page by page, `limit` at a time. */
    async function walk(cookie: string, limit: number): Promise<string[][]> {
      const pages: string[][] = [];
      let query = `?limit=${String(limit)}`;
      for (;;) {
        const { status, body } = await list(cookie, query);
        expect(status).toBe(200);
        pages.push(body.items.map((row) => row.id));
        if (body.nextCursor === null) return pages;
        query = `?limit=${String(limit)}&cursor=${body.nextCursor}`;
      }
    }

    it('sends 50 rows unless asked', async () => {
      const cookie = await signInMany(50);

      const page = await list(cookie);

      expect(page.body.items).toHaveLength(50);
      expect(page.body.nextCursor).toEqual(expect.any(String));
    });

    it.each([1, 2, 3])(
      'walks every browser exactly once at limit %i, this one first on page one',
      async (limit) => {
        const cookie = await signInMany(4);
        const all = (await list(cookie)).body.items.map((row) => row.id);

        const pages = await walk(cookie, limit);

        expect(pages[0]?.[0]).toBe(await currentId(cookie));
        expect(pages.every((ids) => ids.length <= limit)).toBe(true);
        expect(pages.flat()).toEqual(all);
        expect(all).toHaveLength(5);
      },
    );

    it.each([
      ['not base64url JSON', 'not-a-cursor!'],
      [
        'another list’s cursor',
        Buffer.from(
          '{"createdAt":"2026-05-04T10:00:00.000000Z","id":"0199b6e2-0000-7000-8000-000000000000"}',
        ).toString('base64url'),
      ],
    ])('answers 400 validation_failed on cursor for a cursor that is %s', async (_, cursor) => {
      const page = await list(await signIn(), `?cursor=${cursor}`);

      expect(page).toMatchObject({
        status: 400,
        body: { code: 'validation_failed', errors: [{ field: 'cursor' }] },
      });
    });

    it('answers 400 validation_failed on limit above 100', async () => {
      const page = await list(await signIn(), '?limit=101');

      expect(page).toMatchObject({ status: 400, body: { errors: [{ field: 'limit' }] } });
    });
  });

  it('answers 401 not_signed_in to a signed-out caller', async () => {
    const page = await list(undefined);

    expect(page).toMatchObject({ status: 401, body: { code: 'not_signed_in' } });
  });
});
