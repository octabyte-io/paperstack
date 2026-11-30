import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Clock } from '../clock/clock.js';
import { scopes } from '../roles/scopes.js';
import { startApi } from '../start-api.js';
import { addAccessToken, bearer, type TestAccessToken } from '../testing/access-tokens.js';
import { emptyAuditLogSql, emptyDatabaseSql, readAuditLog } from '../testing/audit.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { askForResetLink, completeReset, mailEnv } from '../testing/password-resets.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, setDeactivated, signIn } from '../testing/users.js';

const hour = 60 * 60 * 1000;

/** What a token's entries name of a test token with every scope, ending in 2099. */
const everyScopeTill2099 = { scopes: [...scopes], expiresAt: '2099-01-01T00:00:00.000Z' };

describe('deactivation and password reset end access tokens for good', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let api: INestApplication;
  let url: string;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  let ownerCookie: string;
  /** A Member: Mo Diaz. */
  let member: Awaited<ReturnType<typeof addPerson>>;
  const clock = new TestClock();
  const sql = (statement: string, values?: unknown[]) =>
    queryTestDatabase(database.getConnectionUri(), statement, values);

  beforeAll(async () => {
    [database, mailpit] = await Promise.all([startTestDatabase(), startTestMailpit()]);
    clock.set(new Date('2026-06-01T08:00:00.000Z'));
    api = await startApi(testApiEnv(database.getConnectionUri(), mailEnv(mailpit)), {
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    url = await api.getUrl();
  });

  beforeEach(async () => {
    // Each test starts past the last one's brake windows.
    clock.set(new Date(clock.now().getTime() + hour));
    await sql(emptyDatabaseSql);
    await mailpit.clear();
    owner = await addOwner(database.getConnectionUri());
    ownerCookie = await signIn(url, owner);
    member = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
    // Signing in is no part of what the tests record.
    await sql(emptyAuditLogSql);
  });

  afterAll(async () => {
    await api.close();
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  /** Gives the Member (or `membershipId`) a working token named `name`. */
  const addToken = (name: string, membershipId = member.membershipId): Promise<TestAccessToken> =>
    addAccessToken(database.getConnectionUri(), membershipId, { name });

  /** The status `token` gets calling in. */
  const callStatus = async ({ token }: TestAccessToken) =>
    (await fetch(`${url}/api/v1/me`, { headers: bearer(token) })).status;

  /** What `token` gets calling in, when it is refused. */
  async function refusal({ token }: TestAccessToken) {
    const response = await fetch(`${url}/api/v1/me`, { headers: bearer(token) });
    return { status: response.status, code: ((await response.json()) as { code?: string }).code };
  }

  const invalidToken = { status: 401, code: 'invalid_token' };

  /** The tokens' revoked columns, oldest made first. */
  const revokedColumns = async (tokens: TestAccessToken[]) =>
    sql(
      `select id::text, revoked_at, revoked_by_user_id::text as "byUserId",
              revoked_by_name as "byName", revoked_by_role as "byRole"
       from access_tokens where id = any($1::uuid[])`,
      [tokens.map((token) => token.id)],
    );

  /** Mo's new password, chosen with the reset link mailed to them. */
  async function resetThroughEmail(email = member.email) {
    expect((await askForResetLink(url, email)).status).toBe(202);
    const mailed = await vi.waitFor(
      async () => {
        const caught = await mailpit.latestTo(email);
        if (!caught) throw new Error('No reset email yet');
        return caught;
      },
      { timeout: 10_000, interval: 100 },
    );
    const token = /\/reset-password#([\w-]+)\n/.exec(mailed.Text)?.[1];
    expect(
      (await completeReset(url, { token, password: 'a brand new sentence here' })).status,
    ).toBe(204);
  }

  describe('deactivating a membership', () => {
    it('revokes every working token, each entry started by the deactivation', async () => {
      const tokens = [
        await addToken('Backup script'),
        await addToken('Scanner inbox'),
        await addToken('Nightly report'),
      ];
      expect(await Promise.all(tokens.map(callStatus))).toEqual([200, 200, 200]);

      await setDeactivated(url, ownerCookie, member.membershipId, true);

      for (const token of tokens) expect(await refusal(token)).toEqual(invalidToken);
      const [deactivated, ...rest] = await readAuditLog(url, ownerCookie);
      expect(rest).toEqual([]);
      expect(deactivated).toMatchObject({
        activity: 'membership.deactivated',
        subject: { kind: 'person', id: member.userId, name: 'Mo Diaz' },
        startedCount: 3,
      });
      const started = await readAuditLog(url, ownerCookie, `causedBy=${String(deactivated?.id)}`);
      expect(started.map((entry) => entry.subject.name).sort()).toEqual([
        'Backup script',
        'Nightly report',
        'Scanner inbox',
      ]);
      for (const entry of started) {
        const token = tokens.find((one) => one.id === entry.subject.id);
        expect(entry).toMatchObject({
          activity: 'access_token.revoked',
          doer: { kind: 'person', userId: owner.userId, name: 'Ann Lee' },
          subject: { kind: 'access_token' },
          details: {
            person: 'Mo Diaz',
            userId: member.userId,
            hint: token?.hint,
            ...everyScopeTill2099,
          },
        });
      }
    });

    it('saves who deactivated as who revoked, and reactivating brings nothing back', async () => {
      const tokens = [await addToken('Backup script'), await addToken('Scanner inbox')];

      await setDeactivated(url, ownerCookie, member.membershipId, true);
      await setDeactivated(url, ownerCookie, member.membershipId, false);

      for (const token of tokens) expect(await refusal(token)).toEqual(invalidToken);
      for (const row of await revokedColumns(tokens)) {
        expect(row).toMatchObject({
          revoked_at: clock.now(),
          byUserId: owner.userId,
          byName: 'Ann Lee',
          byRole: 'owner',
        });
      }
    });

    it('leaves ended tokens and other people’s tokens as they are', async () => {
      const bo = await addPerson(database.getConnectionUri(), owner.organizationId, 'member', {
        name: 'Bo Park',
        email: 'bo@example.com',
      });
      const bos = await addToken('Bo’s script', bo.membershipId);
      const expired = await addAccessToken(database.getConnectionUri(), member.membershipId, {
        name: 'Old one',
        expiresAt: '2026-01-01T00:00:00Z',
      });

      await setDeactivated(url, ownerCookie, member.membershipId, true);

      expect(await callStatus(bos)).toBe(200);
      expect(await revokedColumns([bos, expired])).toMatchObject([
        { revoked_at: null },
        { revoked_at: null },
      ]);
    });

    it('starts no entries when there are no working tokens', async () => {
      await setDeactivated(url, ownerCookie, member.membershipId, true);

      const [deactivated, ...rest] = await readAuditLog(url, ownerCookie);
      expect(rest).toEqual([]);
      expect(deactivated).toMatchObject({ activity: 'membership.deactivated', startedCount: 0 });
    });
  });

  describe('a password reset through the email link', () => {
    /** Mo's place in a second organization, "Beta Files", as an Admin. */
    async function inSecondOrganization() {
      const [organization] = await sql(
        `insert into organizations (name, slug) values ('Beta Files', 'beta-files') returning id::text`,
      );
      const [membership] = await sql(
        `insert into memberships (organization_id, user_id, role)
         values ($1, $2, 'admin') returning id::text`,
        [organization?.id, member.userId],
      );
      return { organizationId: String(organization?.id), membershipId: String(membership?.id) };
    }

    /** The second organization's top entries, each with the activities and token ids it started. */
    const entriesIn = async (organizationId: string) =>
      sql(
        `select starter.activity, starter.doer_user_id::text as "doerUserId",
                starter.started_count as "startedCount",
                coalesce(array_agg(started.subject_id::text order by started.subject_name)
                  filter (where started.id is not null), '{}') as "tokenIds",
                coalesce(array_agg(distinct started.activity)
                  filter (where started.id is not null), '{}') as "startedActivities"
         from audit_entries starter
         left join audit_entries started on started.caused_by = starter.id
         where starter.organization_id = $1 and starter.caused_by is null
         group by starter.id`,
        [organizationId],
      );

    it("revokes the user's working tokens in every organization, folded under each one's reset entry", async () => {
      const beta = await inSecondOrganization();
      const acmeTokens = [await addToken('Backup script'), await addToken('Scanner inbox')];
      const betaToken = await addToken('Beta sync', beta.membershipId);

      await resetThroughEmail();

      for (const token of [...acmeTokens, betaToken]) {
        expect(await refusal(token)).toEqual(invalidToken);
      }
      const [reset, ...rest] = await readAuditLog(url, ownerCookie);
      expect(rest).toEqual([]);
      expect(reset).toMatchObject({
        activity: 'user.password_reset',
        doer: { kind: 'person', userId: member.userId },
        startedCount: 2,
      });
      const started = await readAuditLog(url, ownerCookie, `causedBy=${String(reset?.id)}`);
      expect(started.map((entry) => entry.subject.id).sort()).toEqual(
        acmeTokens.map((token) => token.id).sort(),
      );
      for (const entry of started) {
        expect(entry).toMatchObject({
          activity: 'access_token.revoked',
          doer: { kind: 'person', userId: member.userId, name: 'Mo Diaz' },
          details: { person: 'Mo Diaz', userId: member.userId, ...everyScopeTill2099 },
        });
      }
      expect(await entriesIn(beta.organizationId)).toEqual([
        {
          activity: 'user.password_reset',
          doerUserId: member.userId,
          startedCount: 1,
          tokenIds: [betaToken.id],
          startedActivities: ['access_token.revoked'],
        },
      ]);
      expect(await revokedColumns([...acmeTokens, betaToken])).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: acmeTokens[0]?.id, byName: 'Mo Diaz', byRole: 'member' }),
          expect.objectContaining({ id: acmeTokens[1]?.id, byName: 'Mo Diaz', byRole: 'member' }),
          expect.objectContaining({ id: betaToken.id, byUserId: member.userId, byRole: 'admin' }),
        ]),
      );
    });

    it('starts no entries when there are no working tokens', async () => {
      await resetThroughEmail();

      const [reset, ...rest] = await readAuditLog(url, ownerCookie);
      expect(rest).toEqual([]);
      expect(reset).toMatchObject({ activity: 'user.password_reset', startedCount: 0 });
    });
  });

  describe('changes that end nothing', () => {
    it('a password change while signed in leaves tokens working', async () => {
      const token = await addToken('Backup script');
      const cookie = await signIn(url, member);

      const response = await fetch(`${url}/api/v1/me/password`, {
        method: 'PUT',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          currentPassword: member.password,
          newPassword: 'a brand new sentence here',
        }),
      });

      expect(response.status).toBe(204);
      expect(await callStatus(token)).toBe(200);
      expect(await revokedColumns([token])).toMatchObject([{ revoked_at: null }]);
    });

    it('a role change leaves tokens working', async () => {
      const token = await addToken('Backup script');

      const response = await fetch(`${url}/api/v1/memberships/${member.membershipId}`, {
        method: 'PATCH',
        headers: { cookie: ownerCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'viewer' }),
      });

      expect(response.status).toBe(200);
      expect(await callStatus(token)).toBe(200);
      const [changed, ...rest] = await readAuditLog(url, ownerCookie);
      expect(rest).toEqual([]);
      expect(changed).toMatchObject({ activity: 'membership.role_changed', startedCount: 0 });
    });
  });
});
