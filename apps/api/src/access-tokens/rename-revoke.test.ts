import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { linkHash } from '../database/link-token.js';
import type { Scope } from '../roles/scopes.js';
import { addAccessToken, bearer, type TestAccessToken } from '../testing/access-tokens.js';
import { emptyAuditLog, readAuditLog } from '../testing/audit.js';
import { TestClock } from '../testing/test-clock.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const now = new Date('2026-06-01T10:00:00.000Z');
const later = new Date('2026-06-02T12:30:00.000Z');
const unknownId = '01900000-0000-7000-8000-000000000000';

/** A token with two scopes, ending in December: what its entries' details name. */
const narrowToken = {
  scopes: ['documents:read', 'audit:read'] as Scope[],
  expiresAt: '2026-12-01T00:00:00Z',
};

const notFound = {
  status: 404,
  body: { code: 'access_token_not_found', detail: 'No such access token.' },
};

describe('renaming and revoking your own access tokens', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const clock = new TestClock();
  /** A Member: Mo Diaz. */
  let member: Awaited<ReturnType<typeof addPerson>>;
  let memberCookie: string;
  /** Another Member, whose tokens Mo can't touch. */
  let other: Awaited<ReturnType<typeof addPerson>>;

  beforeAll(async () => {
    clock.set(now);
    harness = await startUploadHarness({ clock });
    member = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member');
    memberCookie = await signIn(harness.url, member);
    other = await addPerson(harness.databaseUrl, harness.owner.organizationId, 'member', {
      name: 'Bo Park',
      email: 'bo@example.com',
    });
  });

  beforeEach(async () => {
    clock.set(now);
    await harness.sql('truncate access_tokens');
    await emptyAuditLog(harness.databaseUrl);
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** Gives the Member (or `membershipId`) a token straight in the database. */
  const addToken = (
    options: { name?: string; scopes?: Scope[]; expiresAt?: string } = {},
    membershipId = member.membershipId,
  ): Promise<TestAccessToken> => addAccessToken(harness.databaseUrl, membershipId, options);

  /** Calls `method` on the token `id` as the Member (or `cookie`'s holder), sending `body`. */
  async function send(
    method: 'PATCH' | 'DELETE',
    id: string,
    body?: object,
    cookie = memberCookie,
  ) {
    const response = await fetch(`${harness.url}/api/v1/access-tokens/${id}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text === '' ? {} : JSON.parse(text)) as Record<string, unknown>,
    };
  }

  const rename = (id: string, name: unknown, cookie?: string) =>
    send('PATCH', id, { name }, cookie);
  const revoke = (id: string, cookie?: string) => send('DELETE', id, undefined, cookie);

  /** Revokes `id` straight in the database, an hour before `now`. */
  const revokedBefore = (id: string) =>
    harness.sql(
      `update access_tokens set revoked_at = $2::timestamptz - interval '1 hour' where id = $1`,
      [id, now.toISOString()],
    );

  const row = async (id: string) =>
    (await harness.sql('select * from access_tokens where id = $1', [id]))[0];

  describe('PATCH /api/v1/access-tokens/:id', () => {
    it('renames a working token, trimmed, and answers it as its lists show it', async () => {
      const backup = await addToken();

      const answer = await rename(backup.id, '  Nightly backup  ');

      expect(answer).toMatchObject({
        status: 200,
        body: { id: backup.id, name: 'Nightly backup', hint: backup.hint, status: 'working' },
      });
      expect(answer.body).not.toHaveProperty('token');
      expect((await row(backup.id))?.name).toBe('Nightly backup');
    });

    it('records access_token.renamed with the old and new name, whose token, its scopes and expiry', async () => {
      const backup = await addToken(narrowToken);

      await rename(backup.id, 'Nightly backup');

      expect(await readAuditLog(harness.url, harness.cookie)).toMatchObject([
        {
          activity: 'access_token.renamed',
          doer: { kind: 'person', userId: member.userId, name: 'Mo Diaz' },
          subject: { kind: 'access_token', id: backup.id, name: 'Nightly backup' },
          details: {
            person: 'Mo Diaz',
            userId: member.userId,
            hint: backup.hint,
            scopes: ['documents:read', 'audit:read'],
            expiresAt: '2026-12-01T00:00:00.000Z',
            name: { from: 'Backup script', to: 'Nightly backup' },
          },
        },
      ]);
    });

    it('refuses a name another working token of theirs has, ignoring case', async () => {
      const backup = await addToken();
      await addToken({ name: 'Scanner inbox' });

      expect(await rename(backup.id, 'scanner INBOX')).toMatchObject({
        status: 409,
        body: { code: 'access_token_name_taken' },
      });
      expect((await row(backup.id))?.name).toBe('Backup script');
    });

    it('takes a name an ended token has, or a working token of someone else', async () => {
      const backup = await addToken();
      await revokedBefore((await addToken({ name: 'Scanner inbox' })).id);
      await addToken({ name: 'Expired one', expiresAt: '2026-05-01T00:00:00Z' });
      await addToken({ name: 'Bo’s script' }, other.membershipId);

      expect((await rename(backup.id, 'Scanner inbox')).status).toBe(200);
      expect((await rename(backup.id, 'Expired one')).status).toBe(200);
      expect((await rename(backup.id, 'Bo’s script')).status).toBe(200);
    });

    it('lets a token keep its own name in other letter cases', async () => {
      const backup = await addToken();

      expect(await rename(backup.id, 'BACKUP script')).toMatchObject({
        status: 200,
        body: { name: 'BACKUP script' },
      });
    });

    it('refuses an ended token as not found and records nothing', async () => {
      const revoked = await addToken();
      await revokedBefore(revoked.id);
      const expired = await addToken({ name: 'Old', expiresAt: '2026-05-01T00:00:00Z' });

      expect(await rename(revoked.id, 'New name')).toMatchObject(notFound);
      expect(await rename(expired.id, 'New name')).toMatchObject(notFound);
      expect(await readAuditLog(harness.url, harness.cookie)).toEqual([]);
    });

    it.each([
      ['empty', '   '],
      ['too long', 'x'.repeat(101)],
      ['on two lines', 'Backup\nscript'],
      ['not text', 7],
    ])('refuses a name that is %s', async (_, name) => {
      const backup = await addToken();

      expect(await rename(backup.id, name)).toMatchObject({
        status: 400,
        body: { code: 'validation_failed' },
      });
    });

    it('refuses scopes or expiry: they never change after making', async () => {
      const backup = await addToken();

      expect(
        await send('PATCH', backup.id, { name: 'New', scopes: ['documents:read'] }),
      ).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
      expect(
        await send('PATCH', backup.id, { name: 'New', expiresAt: '2026-07-01T00:00:00Z' }),
      ).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
    });
  });

  describe('DELETE /api/v1/access-tokens/:id', () => {
    it('answers 204, and the token then gets the same 401 as any bad token', async () => {
      const backup = await addToken();
      expect(
        (await fetch(`${harness.url}/api/v1/me`, { headers: bearer(backup.token) })).status,
      ).toBe(200);
      clock.set(later);

      expect(await revoke(backup.id)).toEqual({ status: 204, body: {} });

      const refused = await fetch(`${harness.url}/api/v1/me`, { headers: bearer(backup.token) });
      expect(refused.status).toBe(401);
      expect(await refused.json()).toMatchObject({ code: 'invalid_token' });
    });

    it('lists it as revoked by the person, as they were, at that moment', async () => {
      const backup = await addToken();
      clock.set(later);

      await revoke(backup.id);

      const listed = await fetch(`${harness.url}/api/v1/access-tokens`, {
        headers: { cookie: memberCookie },
      });
      expect(await listed.json()).toMatchObject({
        items: [
          {
            id: backup.id,
            status: 'revoked',
            revokedAt: later.toISOString(),
            revokedBy: { name: 'Mo Diaz', role: 'member' },
          },
        ],
      });
      expect(await row(backup.id)).toMatchObject({ revoked_by_user_id: member.userId });
    });

    it('records access_token.revoked with the person as doer, its scopes and expiry, never the secret or hash', async () => {
      const backup = await addToken(narrowToken);

      await revoke(backup.id);

      expect(await readAuditLog(harness.url, harness.cookie)).toMatchObject([
        {
          activity: 'access_token.revoked',
          doer: { kind: 'person', userId: member.userId, name: 'Mo Diaz' },
          subject: { kind: 'access_token', id: backup.id, name: 'Backup script' },
          details: {
            person: 'Mo Diaz',
            userId: member.userId,
            hint: backup.hint,
            scopes: ['documents:read', 'audit:read'],
            expiresAt: '2026-12-01T00:00:00.000Z',
          },
        },
      ]);
      const stored = JSON.stringify(
        await harness.sql('select row_to_json(audit_entries) as entry from audit_entries'),
      );
      expect(stored).not.toContain(backup.token);
      expect(stored).not.toContain(linkHash(backup.token));
    });

    it('revoking an ended token again is a quiet 204 writing nothing', async () => {
      const backup = await addToken();
      await revoke(backup.id);
      await emptyAuditLog(harness.databaseUrl);
      const revokedAt = (await row(backup.id))?.revoked_at;
      const expired = await addToken({ name: 'Old', expiresAt: '2026-05-01T00:00:00Z' });
      clock.set(later);

      expect(await revoke(backup.id)).toEqual({ status: 204, body: {} });
      expect(await revoke(expired.id)).toEqual({ status: 204, body: {} });
      expect((await row(backup.id))?.revoked_at).toEqual(revokedAt);
      expect((await row(expired.id))?.revoked_at).toBeNull();
      expect(await readAuditLog(harness.url, harness.cookie)).toEqual([]);
    });

    it('frees the name for a new token', async () => {
      const backup = await addToken();
      await revoke(backup.id);

      const made = await fetch(`${harness.url}/api/v1/access-tokens`, {
        method: 'POST',
        headers: { cookie: memberCookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Backup script',
          scopes: ['documents:read'],
          expiry: { days: 30 },
          currentPassword: member.password,
        }),
      });
      expect(made.status).toBe(201);
    });
  });

  describe.each([
    ['PATCH', (id: string) => rename(id, 'New name')],
    ['DELETE', (id: string) => revoke(id)],
  ] as const)('%s on a token that isn’t the caller’s', (_, call) => {
    it('answers 404 access_token_not_found for someone else’s, a missing or a malformed id', async () => {
      const theirs = await addToken({}, other.membershipId);

      for (const id of [theirs.id, unknownId, 'not-an-id', '12345']) {
        expect(await call(id)).toMatchObject(notFound);
      }
      expect(await row(theirs.id)).toMatchObject({ name: 'Backup script', revoked_at: null });
      expect(await readAuditLog(harness.url, harness.cookie)).toEqual([]);
    });
  });

  it('refuses a token caller: managing tokens is for the browser', async () => {
    const backup = await addToken();

    const answer = await fetch(`${harness.url}/api/v1/access-tokens/${backup.id}`, {
      method: 'DELETE',
      headers: bearer(backup.token),
    });

    expect(answer.status).toBe(403);
    expect(await answer.json()).toMatchObject({ code: 'not_for_access_tokens' });
  });
});
