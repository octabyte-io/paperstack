import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestClock } from '../testing/test-clock.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const minute = 60 * 1000;
const day = 24 * 60 * minute;
const start = new Date('2026-06-01T10:00:00.000Z');

describe('GET /api/v1/access-tokens', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const clock = new TestClock();
  /** A Member: Mo Diaz. */
  let member: Awaited<ReturnType<typeof addPerson>>;
  let memberCookie: string;
  let viewer: Awaited<ReturnType<typeof addPerson>>;
  let viewerCookie: string;

  beforeAll(async () => {
    clock.set(start);
    harness = await startUploadHarness({ clock });
    member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    memberCookie = await signIn(harness.url, member);
    viewer = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'viewer', {
      name: 'Vi Park',
      email: 'vi@example.com',
    });
    viewerCookie = await signIn(harness.url, viewer);
  });

  beforeEach(async () => {
    clock.set(start);
    await harness.sql('truncate access_tokens');
  });

  afterAll(async () => {
    await harness.stop();
  });

  /**
   * Makes a token named `name` as the Member (or `as`, with `password`), lasting `days`, one minute
   * after the last one made: its id and the token itself.
   */
  async function make(
    name: string,
    { days = 30, as = memberCookie, password = member.password } = {},
  ): Promise<{ id: string; token: string }> {
    clock.set(new Date(clock.now().getTime() + minute));
    const response = await fetch(`${harness.url}/api/v1/access-tokens`, {
      method: 'POST',
      headers: { cookie: as, 'content-type': 'application/json' },
      body: JSON.stringify({
        name,
        scopes: ['documents:read'],
        expiry: { days },
        currentPassword: password,
      }),
    });
    expect(response.status).toBe(201);
    return (await response.json()) as { id: string; token: string };
  }

  /** Lists the tokens as `cookie`'s holder (the Member unless given), with `query`. */
  async function list(query = '', cookie = memberCookie) {
    const response = await fetch(`${harness.url}/api/v1/access-tokens${query}`, {
      headers: { cookie },
    });
    const text = await response.text();
    return {
      status: response.status,
      text,
      body: JSON.parse(text) as {
        items: { id: string; name: string; status: string; [key: string]: unknown }[];
        nextCursor: string | null;
      },
    };
  }

  const names = (body: { items: { name: string }[] }) => body.items.map(({ name }) => name);

  it("lists the caller's own tokens, newest made first, never with the token itself", async () => {
    const backup = await make('Backup script');
    const scanner = await make('Scanner inbox');

    const answer = await list();

    expect(answer.status).toBe(200);
    expect(names(answer.body)).toEqual(['Scanner inbox', 'Backup script']);
    expect(answer.body.items[1]).toEqual({
      id: backup.id,
      name: 'Backup script',
      hint: backup.token.slice(-4),
      scopes: ['documents:read'],
      createdAt: new Date(start.getTime() + minute).toISOString(),
      expiresAt: new Date(start.getTime() + minute + 30 * day).toISOString(),
      lastUsedAt: null,
      lastUsedIp: null,
      lastUsedProgram: null,
      status: 'working',
      revokedAt: null,
      revokedBy: null,
    });
    expect(answer.body.nextCursor).toBeNull();
    for (const { token } of [backup, scanner]) {
      expect(answer.text).not.toContain(token.slice(4, 47));
    }
    expect(answer.text).not.toMatch(/token_?hash/iu);
  });

  it('pages with a cursor, going on after the last token shown', async () => {
    for (const name of ['One', 'Two', 'Three']) await make(name);

    const first = await list('?limit=2');
    const second = await list(`?limit=2&cursor=${String(first.body.nextCursor)}`);

    expect(names(first.body)).toEqual(['Three', 'Two']);
    expect(first.body.nextCursor).toEqual(expect.any(String));
    expect(names(second.body)).toEqual(['One']);
    expect(second.body.nextCursor).toBeNull();
  });

  it('refuses a cursor it never gave out', async () => {
    const answer = await list('?cursor=made-up');

    expect(answer.status).toBe(400);
  });

  it("leaves out other people's tokens and the caller's tokens in other organizations", async () => {
    await make('Mine');
    await make('Vi’s', { as: viewerCookie, password: viewer.password });
    const [elsewhere] = await harness.sql(
      `insert into organizations (name, slug) values ('Other Co', 'other-co') returning id::text`,
    );
    const [otherMembership] = await harness.sql(
      `insert into memberships (organization_id, user_id, role) values ($1, $2, 'member')
       returning id::text`,
      [elsewhere?.id, member.userId],
    );
    await harness.sql(
      `insert into access_tokens (membership_id, name, scopes, token_hash, hint, expires_at)
       values ($1, 'Elsewhere', array['documents:read'], 'not-a-real-hash', 'abcd', $2)`,
      [otherMembership?.id, new Date(start.getTime() + 30 * day)],
    );

    expect(names((await list()).body)).toEqual(['Mine']);
    expect(names((await list('', viewerCookie)).body)).toEqual(['Vi’s']);
  });

  it('keeps ended tokens listed with their status and who revoked them', async () => {
    const shortLived = await make('Short lived', { days: 7 });
    const revoked = await make('Revoked one');
    await make('Still working');
    await harness.sql(
      `update access_tokens set revoked_at = $2, revoked_by_user_id = $3,
         revoked_by_name = 'Ann Lee', revoked_by_role = 'owner' where id = $1`,
      [revoked.id, new Date(start.getTime() + day), harness.owner.userId],
    );
    clock.set(new Date(start.getTime() + 8 * day));

    const { body } = await list();
    const byName = Object.fromEntries(body.items.map((item) => [item.name, item]));

    expect(byName['Still working']?.status).toBe('working');
    expect(byName['Short lived']).toMatchObject({ id: shortLived.id, status: 'expired' });
    expect(byName['Revoked one']).toMatchObject({
      status: 'revoked',
      revokedAt: new Date(start.getTime() + day).toISOString(),
      revokedBy: { name: 'Ann Lee', role: 'owner' },
    });
  });
});
