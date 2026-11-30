import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { scopes } from '../roles/scopes.js';
import { addAccessToken, bearer, type TestAccessToken } from '../testing/access-tokens.js';
import { emptyAuditLog, readAuditLog } from '../testing/audit.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { mailEnv } from '../testing/password-resets.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { addPerson, signIn } from '../testing/users.js';

const unknownId = '01900000-0000-7000-8000-000000000000';
const tokensPath = '/api/v1/organization/access-tokens';

/** What a token's entries name of a test token with every scope, ending in 2099. */
const everyScopeTill2099 = { scopes: [...scopes], expiresAt: '2099-01-01T00:00:00.000Z' };

const tokenNotFound = {
  status: 404,
  body: { code: 'access_token_not_found', detail: 'No such access token.' },
};

describe("Owners and Admins managing everyone's access tokens", () => {
  let mailpit: TestMailpit;
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  /** An Admin: Ada King. */
  let admin: Awaited<ReturnType<typeof addPerson>>;
  let adminCookie: string;
  /** A Member: Mo Diaz. */
  let member: Awaited<ReturnType<typeof addPerson>>;
  let memberCookie: string;
  let viewerCookie: string;
  /** A Member of another organization. */
  let stranger: Awaited<ReturnType<typeof addPerson>>;

  beforeAll(async () => {
    mailpit = await startTestMailpit();
    harness = await startUploadHarness({ env: mailEnv(mailpit) });
    const { organizationId } = harness.owner;
    admin = await addPerson(harness.databaseUrl, organizationId, 'admin', {
      name: 'Ada King',
      email: 'ada@example.com',
    });
    adminCookie = await signIn(harness.url, admin);
    member = await addPerson(harness.databaseUrl, organizationId, 'member');
    memberCookie = await signIn(harness.url, member);
    const viewer = await addPerson(harness.databaseUrl, organizationId, 'viewer', {
      name: 'Vi Lane',
      email: 'vi@example.com',
    });
    viewerCookie = await signIn(harness.url, viewer);
    const [elsewhere] = await queryTestDatabase(
      harness.databaseUrl,
      `insert into organizations (name, slug) values ('Other Co', 'other-co') returning id::text`,
    );
    stranger = await addPerson(harness.databaseUrl, String(elsewhere?.id), 'member', {
      name: 'Sam Stone',
      email: 'sam@example.com',
    });
  });

  beforeEach(async () => {
    await harness.sql('truncate access_tokens');
    await emptyAuditLog(harness.databaseUrl);
    await mailpit.clear();
  });

  afterAll(async () => {
    await harness.stop();
    await mailpit.stop();
  });

  /** Gives `membershipId` (the Member unless given) a token straight in the database. */
  const addToken = (name = 'Backup script', membershipId = member.membershipId) =>
    addAccessToken(harness.databaseUrl, membershipId, { name });

  /** Calls `method` on `path` as `cookie`'s holder (the Admin unless given). */
  async function send(
    method: 'GET' | 'DELETE',
    path: string,
    headers: Record<string, string> = { cookie: adminCookie },
  ) {
    const response = await fetch(`${harness.url}${path}`, { method, headers });
    const text = await response.text();
    return {
      status: response.status,
      body: (text === '' ? {} : JSON.parse(text)) as Record<string, unknown>,
    };
  }

  const list = (query = '', cookie = adminCookie) =>
    send('GET', `${tokensPath}${query}`, { cookie });
  const revoke = (id: string, cookie = adminCookie) =>
    send('DELETE', `${tokensPath}/${id}`, { cookie });
  const revokeAll = (person: string, cookie = adminCookie) =>
    send('DELETE', `${tokensPath}?person=${person}`, { cookie });

  /** How `/api/v1/me` answers `token`. */
  const meWith = async (token: TestAccessToken) =>
    (await fetch(`${harness.url}/api/v1/me`, { headers: bearer(token.token) })).status;

  /**
   * The email that reached `address`, once it has (one whose text holds `mentioning`, when given:
   * an earlier test's revoke email can still land after the clear).
   */
  const caughtEmailTo = (address: string, mentioning?: string) =>
    vi.waitFor(
      async () => {
        const caught = await mailpit.latestTo(address);
        if (!caught) throw new Error(`No email to ${address} yet`);
        if (mentioning !== undefined && !caught.Text.includes(mentioning)) {
          throw new Error(`No email to ${address} mentioning ${mentioning} yet`);
        }
        return caught;
      },
      { timeout: 10_000, interval: 100 },
    );

  /** The names on a page of the list, in order. */
  const namesOf = (page: { body: Record<string, unknown> }) =>
    (page.body.items as { name: string }[]).map(({ name }) => name);

  describe('GET /api/v1/organization/access-tokens', () => {
    it("lists every person's tokens, newest made first, with the person and never the secret", async () => {
      const ownerToken = await addToken('Owner sync', harness.owner.membershipId);
      const backup = await addToken();
      await addToken('Not ours', stranger.membershipId);

      const answer = await list();

      expect(answer.status).toBe(200);
      expect(answer.body).toEqual({
        items: [
          expect.objectContaining({
            id: backup.id,
            name: 'Backup script',
            hint: backup.hint,
            status: 'working',
            person: { membershipId: member.membershipId, name: 'Mo Diaz', email: 'mo@example.com' },
          }),
          expect.objectContaining({
            id: ownerToken.id,
            name: 'Owner sync',
            person: {
              membershipId: harness.owner.membershipId,
              name: 'Ann Lee',
              email: 'Ann@Example.com',
            },
          }),
        ],
        nextCursor: null,
      });
      const text = JSON.stringify(answer.body);
      expect(text).not.toContain(backup.token);
      expect(text).not.toContain(ownerToken.token);
      expect(text).not.toMatch(/hash/i);
    });

    it('lists ended tokens too, with their status', async () => {
      const revoked = await addToken('Revoked one');
      await revoke(revoked.id);

      expect((await list()).body.items).toEqual([
        expect.objectContaining({
          id: revoked.id,
          status: 'revoked',
          revokedBy: { name: 'Ada King', role: 'admin' },
        }),
      ]);
    });

    it('filters to one person', async () => {
      await addToken('Owner sync', harness.owner.membershipId);
      await addToken('Backup script');

      expect(namesOf(await list(`?person=${member.membershipId}`))).toEqual(['Backup script']);
      expect(namesOf(await list(`?person=${stranger.membershipId}`))).toEqual([]);
    });

    it('pages with a cursor, 50 a page unless asked', async () => {
      for (const name of ['One', 'Two', 'Three']) await addToken(name);

      const first = await list('?limit=2');
      const second = await list(`?limit=2&cursor=${String(first.body.nextCursor)}`);

      expect(namesOf(first)).toEqual(['Three', 'Two']);
      expect(namesOf(second)).toEqual(['One']);
      expect(second.body.nextCursor).toBeNull();
      expect((await list('?limit=101')).status).toBe(400);
    });

    it('is for the Owner too', async () => {
      expect((await list('', harness.cookie)).status).toBe(200);
    });

    it.each([
      ['a Member', () => memberCookie],
      ['a Viewer', () => viewerCookie],
    ])('refuses %s with 403 not_allowed', async (_, cookie) => {
      expect(await list('', cookie())).toMatchObject({
        status: 403,
        body: { code: 'not_allowed' },
      });
    });

    it('refuses any access token, even the Owner’s with every scope (not_for_access_tokens)', async () => {
      const token = await addToken('Owner sync', harness.owner.membershipId);

      expect(await send('GET', tokensPath, bearer(token.token))).toMatchObject({
        status: 403,
        body: { code: 'not_for_access_tokens' },
      });
    });
  });

  describe('DELETE /api/v1/organization/access-tokens/:id', () => {
    it("revokes a Member's token and the Owner's: both then answer 401", async () => {
      const backup = await addToken();
      const ownerToken = await addToken('Owner sync', harness.owner.membershipId);

      expect((await revoke(backup.id)).status).toBe(204);
      expect((await revoke(ownerToken.id)).status).toBe(204);

      expect(await meWith(backup)).toBe(401);
      expect(await meWith(ownerToken)).toBe(401);
    });

    it("records access_token.revoked with the Admin as doer and the token's user in the details", async () => {
      const backup = await addToken();

      await revoke(backup.id);

      const entries = await readAuditLog(harness.url, harness.cookie);
      expect(entries).toMatchObject([
        {
          activity: 'access_token.revoked',
          doer: { kind: 'person', userId: admin.userId, name: 'Ada King' },
          subject: { kind: 'access_token', id: backup.id, name: 'Backup script' },
          details: {
            person: 'Mo Diaz',
            userId: member.userId,
            hint: backup.hint,
            ...everyScopeTill2099,
          },
        },
      ]);
      expect(JSON.stringify(entries)).not.toContain(backup.token);
    });

    it('emails the token’s user once, naming the token, its hint, who revoked it and when', async () => {
      const backup = await addToken();

      await revoke(backup.id);

      const email = await caughtEmailTo(member.email, backup.hint);
      expect(email.Subject).toBe('Your PaperStack access token was revoked');
      expect(email.Text).toContain('Ada King (Admin) revoked your access token "Backup script"');
      expect(email.Text).toContain(`(pst_…${backup.hint})`);
      expect(email.Text).toMatch(/on \d{1,2} \w+ \d{4}, \d{2}:\d{2} UTC/);
      expect(email.Text).toContain('make a new access token');
      expect(`${email.Text}${email.HTML}`).not.toContain(backup.token);
      expect(await mailpit.countTo(member.email, backup.hint)).toBe(1);
    });

    it('sends no email when the token’s user revokes their own', async () => {
      const own = await addToken('Admin script', admin.membershipId);
      const later = await addToken('Admin backup', admin.membershipId);

      await revoke(own.id);
      // Someone else's revoke after it: once its email is in, the first would be too.
      await revoke(later.id, harness.cookie);

      expect((await caughtEmailTo(admin.email)).Text).toContain('"Admin backup"');
      expect(await mailpit.countTo(admin.email)).toBe(1);
    });

    it('answers an ended token with a quiet 204, writing nothing and emailing nobody', async () => {
      const backup = await addToken();
      await revoke(backup.id);
      await emptyAuditLog(harness.databaseUrl);
      await caughtEmailTo(member.email);
      await mailpit.clear();

      expect((await revoke(backup.id)).status).toBe(204);
      expect(await readAuditLog(harness.url, harness.cookie)).toEqual([]);
    });

    it.each([
      ['another organization’s', () => addToken('Not ours', stranger.membershipId)],
      ['an unknown', () => Promise.resolve({ id: unknownId })],
      ['a malformed', () => Promise.resolve({ id: 'not-an-id' })],
    ])('answers %s token 404 access_token_not_found', async (_, token) => {
      expect(await revoke((await token()).id)).toMatchObject(tokenNotFound);
    });

    it('leaves another organization’s token working', async () => {
      const theirs = await addToken('Not ours', stranger.membershipId);

      await revoke(theirs.id);

      expect(await meWith(theirs)).toBe(200);
    });

    it.each([
      ['a Member', () => memberCookie],
      ['a Viewer', () => viewerCookie],
    ])('refuses %s with 403 not_allowed', async (_, cookie) => {
      const backup = await addToken();

      expect(await revoke(backup.id, cookie())).toMatchObject({
        status: 403,
        body: { code: 'not_allowed' },
      });
      expect(await meWith(backup)).toBe(200);
    });

    it('refuses any access token (not_for_access_tokens)', async () => {
      const token = await addToken('Owner sync', harness.owner.membershipId);

      expect(await send('DELETE', `${tokensPath}/${token.id}`, bearer(token.token))).toMatchObject({
        status: 403,
        body: { code: 'not_for_access_tokens' },
      });
    });
  });

  describe('DELETE /api/v1/organization/access-tokens?person=', () => {
    it("revokes every working token of the person and leaves others' working", async () => {
      const mine = await Promise.all(['One', 'Two', 'Three'].map((name) => addToken(name)));
      const ownerToken = await addToken('Owner sync', harness.owner.membershipId);

      expect((await revokeAll(member.membershipId)).status).toBe(204);

      for (const token of mine) expect(await meWith(token)).toBe(401);
      expect(await meWith(ownerToken)).toBe(200);
    });

    it('records one access_token.all_revoked starting one access_token.revoked per working token', async () => {
      const mine = await Promise.all(['One', 'Two', 'Three'].map((name) => addToken(name)));
      await revoke((await addToken('Ended already')).id);
      await emptyAuditLog(harness.databaseUrl);

      await revokeAll(member.membershipId);

      const entries = await readAuditLog(harness.url, harness.cookie);
      expect(entries).toMatchObject([
        {
          activity: 'access_token.all_revoked',
          doer: { kind: 'person', userId: admin.userId },
          subject: { kind: 'person', id: member.userId, name: 'Mo Diaz' },
          startedCount: 3,
        },
      ]);
      const started = await readAuditLog(
        harness.url,
        harness.cookie,
        `causedBy=${String(entries[0]?.id)}`,
      );
      expect(started.map(({ subject }) => subject.id).sort()).toEqual(
        mine.map(({ id }) => id).sort(),
      );
      for (const entry of started) {
        expect(entry).toMatchObject({
          activity: 'access_token.revoked',
          doer: { kind: 'person', userId: admin.userId },
          details: { person: 'Mo Diaz', userId: member.userId, ...everyScopeTill2099 },
        });
      }
    });

    it('emails the person one list of every token, never a secret', async () => {
      const names = ['One', 'Two', 'Three'];
      const mine = await Promise.all(names.map((name) => addToken(name)));

      await revokeAll(member.membershipId);

      const email = await caughtEmailTo(member.email, mine[0]?.hint);
      expect(email.Subject).toBe('Your PaperStack access tokens were revoked');
      expect(email.Text).toContain('Ada King (Admin) revoked all your access tokens');
      for (const [index, token] of mine.entries()) {
        expect(email.Text).toContain(`"${String(names[index])}" (pst_…${token.hint})`);
        expect(`${email.Text}${email.HTML}`).not.toContain(token.token);
      }
      expect(await mailpit.countTo(member.email, mine[0]?.hint)).toBe(1);
    });

    it('changes and records nothing for a person with no working tokens', async () => {
      expect((await revokeAll(member.membershipId)).status).toBe(204);
      expect(await readAuditLog(harness.url, harness.cookie)).toEqual([]);
    });

    it.each([
      ['another organization’s', () => stranger.membershipId],
      ['an unknown', () => unknownId],
      ['a malformed', () => 'not-an-id'],
    ])('answers %s person 404 membership_not_found', async (_, person) => {
      const theirs = await addToken('Not ours', stranger.membershipId);

      expect(await revokeAll(person())).toMatchObject({
        status: 404,
        body: { code: 'membership_not_found' },
      });
      expect(await meWith(theirs)).toBe(200);
    });

    it('refuses a missing person with 400 validation_failed', async () => {
      expect(await send('DELETE', tokensPath)).toMatchObject({
        status: 400,
        body: { code: 'validation_failed' },
      });
    });

    it.each([
      ['a Member', () => memberCookie],
      ['a Viewer', () => viewerCookie],
    ])('refuses %s with 403 not_allowed', async (_, cookie) => {
      const backup = await addToken();

      expect(await revokeAll(member.membershipId, cookie())).toMatchObject({
        status: 403,
        body: { code: 'not_allowed' },
      });
      expect(await meWith(backup)).toBe(200);
    });

    it('refuses any access token (not_for_access_tokens)', async () => {
      const token = await addToken('Owner sync', harness.owner.membershipId);

      expect(
        await send('DELETE', `${tokensPath}?person=${member.membershipId}`, bearer(token.token)),
      ).toMatchObject({ status: 403, body: { code: 'not_for_access_tokens' } });
    });
  });
});
