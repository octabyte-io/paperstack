import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyAuditLog, readAuditLog } from '../testing/audit.js';
import { TestClock } from '../testing/test-clock.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const day = 24 * 60 * 60 * 1000;
const now = new Date('2026-06-01T10:00:00.000Z');
const in30Days = '2026-07-01T10:00:00.000Z';

describe('POST /api/v1/access-tokens', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const clock = new TestClock();
  /** A Member: Mo Diaz. */
  let member: Awaited<ReturnType<typeof addPerson>>;
  let memberCookie: string;
  let viewer: Awaited<ReturnType<typeof addPerson>>;
  let viewerCookie: string;

  beforeAll(async () => {
    clock.set(now);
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
    clock.set(now);
    await harness.sql('truncate access_tokens');
    await emptyAuditLog(harness.databaseUrl);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Makes a token as `cookie`'s holder (the Member unless given): status, headers and body. */
  async function make(body: Record<string, unknown>, cookie = memberCookie) {
    const response = await fetch(`${harness.url}/api/v1/access-tokens`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      cacheControl: response.headers.get('cache-control'),
      body: (await response.json()) as Record<string, unknown>,
    };
  }

  /** A good making body for the Member, with `changes` on top. */
  const good = (changes: Record<string, unknown> = {}) => ({
    name: 'Backup script',
    scopes: ['documents:read'],
    expiry: { days: 30 },
    currentPassword: member.password,
    ...changes,
  });

  const tokenCount = async () =>
    Number((await harness.sql('select count(*)::int as n from access_tokens'))[0]?.n);

  /** The field names a `400 validation_failed` lists. */
  const badFields = (body: Record<string, unknown>) =>
    (body.errors as { field: string }[]).map(({ field }) => field);

  it('answers 201 with the token, once, not to be stored anywhere', async () => {
    const answer = await make(good());

    expect(answer.status).toBe(201);
    expect(answer.cacheControl).toBe('no-store');
    const token = String(answer.body.token);
    expect(token).toMatch(/^pst_[0-9A-Za-z]{49}$/u);
    expect(answer.body).toEqual({
      id: expect.any(String) as unknown,
      name: 'Backup script',
      hint: token.slice(-4),
      scopes: ['documents:read'],
      createdAt: now.toISOString(),
      expiresAt: in30Days,
      lastUsedAt: null,
      lastUsedIp: null,
      lastUsedProgram: null,
      status: 'working',
      revokedAt: null,
      revokedBy: null,
      token,
    });
  });

  it("never answers the token again, in the person's list nor the organization's", async () => {
    const token = String((await make(good())).body.token);

    for (const [path, cookie] of [
      ['/api/v1/access-tokens', memberCookie],
      ['/api/v1/organization/access-tokens', harness.cookie],
    ] as const) {
      const listed = await fetch(`${harness.url}${path}`, { headers: { cookie } });
      const text = await listed.text();

      expect({ path, status: listed.status, hint: text.includes(token.slice(-4)) }).toEqual({
        path,
        status: 200,
        hint: true,
      });
      expect(text).not.toContain(token.slice(4, 47));
    }
  });

  it('stores only the SHA-256 hash and the hint, never the token', async () => {
    const token = String((await make(good())).body.token);

    const rows = await harness.sql(
      'select token_hash, hint, row_to_json(access_tokens)::text as everything from access_tokens',
    );

    expect(rows).toEqual([
      {
        token_hash: createHash('sha256').update(token).digest('hex'),
        hint: token.slice(-4),
        everything: expect.not.stringContaining(token.slice(4, 47)) as unknown,
      },
    ]);
  });

  it('refuses a wrong current password as the password change does, making nothing', async () => {
    const answer = await make(good({ currentPassword: 'not my password at all' }));

    expect(answer).toMatchObject({
      status: 400,
      body: { code: 'wrong_current_password', detail: 'Your current password is incorrect.' },
    });
    expect(await tokenCount()).toBe(0);
  });

  it('refuses a missing current password', async () => {
    const answer = await make(good({ currentPassword: undefined }));

    expect(answer.status).toBe(400);
    expect(badFields(answer.body)).toEqual(['currentPassword']);
  });

  it('lets a Viewer make a documents:read token', async () => {
    const answer = await make(good({ currentPassword: viewer.password }), viewerCookie);

    expect(answer).toMatchObject({ status: 201, body: { scopes: ['documents:read'] } });
  });

  describe('the name', () => {
    it('is trimmed', async () => {
      expect(await make(good({ name: '  Backup script   ' }))).toMatchObject({
        status: 201,
        body: { name: 'Backup script' },
      });
    });

    it('may be 100 characters, not 101 nor empty', async () => {
      expect((await make(good({ name: 'a'.repeat(100) }))).status).toBe(201);
      for (const name of ['a'.repeat(101), '', '   ']) {
        const answer = await make(good({ name }));
        expect(answer).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
        expect(badFields(answer.body)).toEqual(['name']);
      }
    });

    it('is unique ignoring case among the person’s working tokens', async () => {
      expect((await make(good())).status).toBe(201);

      const again = await make(good({ name: 'BACKUP script' }));

      expect(again).toMatchObject({
        status: 409,
        body: { code: 'access_token_name_taken', detail: 'You already have a token named this.' },
      });
      expect(await tokenCount()).toBe(1);
    });

    it('may be the same as someone else’s token', async () => {
      expect((await make(good())).status).toBe(201);

      const viewers = await make(good({ currentPassword: viewer.password }), viewerCookie);

      expect(viewers.status).toBe(201);
    });

    it('may be reused once the old token was revoked', async () => {
      expect((await make(good())).status).toBe(201);
      await harness.sql('update access_tokens set revoked_at = $1', [now.toISOString()]);

      expect((await make(good())).status).toBe(201);
    });

    it('may be reused once the old token expired', async () => {
      expect((await make(good({ expiry: { days: 7 } }))).status).toBe(201);
      clock.set(new Date(now.getTime() + 7 * day));

      expect((await make(good())).status).toBe(201);
    });
  });

  describe('the scopes', () => {
    it.each([
      ['none', []],
      ['the same one twice', ['documents:read', 'documents:read']],
      ['an unknown one', ['documents:read', 'documents:admin']],
      ['one the role can’t pick', ['documents:read', 'audit:read']],
    ])('refuses %s', async (_, scopes) => {
      const answer = await make(good({ scopes }));

      expect(answer).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
      expect(badFields(answer.body)[0]).toMatch(/^scopes/u);
      expect(await tokenCount()).toBe(0);
    });

    it('lets a Viewer pick nothing but documents:read', async () => {
      const answer = await make(
        good({ scopes: ['documents:write'], currentPassword: viewer.password }),
        viewerCookie,
      );

      expect(answer).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
    });

    it('keeps several, in the order of the scope list', async () => {
      const answer = await make(good({ scopes: ['tags:write', 'documents:read'] }));

      expect(answer).toMatchObject({
        status: 201,
        body: { scopes: ['documents:read', 'tags:write'] },
      });
    });

    it('lets the Owner pick all nine', async () => {
      const all = [
        'documents:read',
        'documents:write',
        'folders:write',
        'tags:write',
        'fields:write',
        'access:write',
        'trash:delete',
        'team:read',
        'audit:read',
      ];

      const answer = await make(
        good({ scopes: all, currentPassword: harness.owner.password }),
        harness.cookie,
      );

      expect(answer).toMatchObject({ status: 201, body: { scopes: all } });
    });
  });

  describe('the expiry', () => {
    it.each([7, 30, 60, 90, 365])('takes %i days', async (days) => {
      const answer = await make(good({ expiry: { days } }));

      expect(answer).toMatchObject({
        status: 201,
        body: { expiresAt: new Date(now.getTime() + days * day).toISOString() },
      });
    });

    it.each([
      ['tomorrow', 1 * day],
      ['exactly 365 days away', 365 * day],
    ])('takes a date %s', async (_, after) => {
      const until = new Date(now.getTime() + after).toISOString();

      expect(await make(good({ expiry: { until } }))).toMatchObject({
        status: 201,
        body: { expiresAt: until },
      });
    });

    it.each([
      ['a date in the past', { until: new Date(now.getTime() - day).toISOString() }],
      ['now', { until: now.toISOString() }],
      ['a date over 365 days away', { until: new Date(now.getTime() + 366 * day).toISOString() }],
      ['not a date', { until: 'next week' }],
      ['another number of days', { days: 14 }],
      ['never', { never: true }],
      ['no days', { days: null }],
      ['both', { days: 30, until: in30Days }],
      ['nothing', null],
      ['a word', 'never'],
    ])('refuses %s', async (_, expiry) => {
      const answer = await make(good({ expiry }));

      expect(answer).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
      expect(badFields(answer.body)[0]).toMatch(/^expiry/u);
      expect(await tokenCount()).toBe(0);
    });
  });

  describe('the limit of 50 working tokens', () => {
    /** Puts `count` tokens of the Member's straight into the database, `ended` or working. */
    async function addTokens(count: number, ended = false) {
      await harness.sql(
        `insert into access_tokens (membership_id, name, scopes, token_hash, hint, expires_at, revoked_at)
         select $1, 'Token ' || n, array['documents:read'], md5(random()::text) || n, 'abcd',
           $2::timestamptz + interval '30 days', ${ended ? '$2::timestamptz' : 'null'}
         from generate_series(1, $3) as n`,
        [member.membershipId, now.toISOString(), count],
      );
    }

    it('refuses the 51st working token', async () => {
      await addTokens(50);

      const answer = await make(good());

      expect(answer).toMatchObject({
        status: 409,
        body: {
          code: 'access_token_limit_reached',
          detail: 'You already have 50 working access tokens. Revoke one you no longer use first.',
        },
      });
      expect(await tokenCount()).toBe(50);
    });

    it('doesn’t count ended tokens', async () => {
      await addTokens(49);
      await addTokens(5, true);

      expect((await make(good())).status).toBe(201);
    });
  });

  it('records access_token.created with the hint, scopes, expiry and whose token, never the secret', async () => {
    const answer = await make(good({ scopes: ['documents:read', 'documents:write'] }));
    const token = String(answer.body.token);

    const entries = await readAuditLog(harness.url, harness.cookie);

    expect(entries).toMatchObject([
      {
        activity: 'access_token.created',
        doer: { kind: 'person', userId: member.userId, name: 'Mo Diaz' },
        subject: { kind: 'access_token', id: answer.body.id, name: 'Backup script' },
        details: {
          person: 'Mo Diaz',
          userId: member.userId,
          hint: token.slice(-4),
          scopes: ['documents:read', 'documents:write'],
          expiresAt: in30Days,
        },
      },
    ]);
    const stored = JSON.stringify(
      await harness.sql('select row_to_json(audit_entries) as entry from audit_entries'),
    );
    expect(stored).not.toContain(token.slice(4, 47));
    expect(stored).not.toContain(createHash('sha256').update(token).digest('hex'));
  });

  it('records nothing when refused', async () => {
    await make(good({ currentPassword: 'not my password at all' }));
    await make(good({ scopes: [] }));

    expect(await readAuditLog(harness.url, harness.cookie)).toEqual([]);
  });

  it('refuses a signed-out caller with 401', async () => {
    expect(await make(good(), '')).toMatchObject({
      status: 401,
      body: { code: 'not_signed_in' },
    });
  });
});
