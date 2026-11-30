import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { day } from '../clock/days.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { emptyAuditLogSql, readAuditLog } from '../testing/audit.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, signIn } from '../testing/users.js';

const now = new Date('2026-06-01T10:00:00.000Z');
/** 30 days before {@link now}: a token that ended then is kept, one that ended earlier goes. */
const line = new Date(now.getTime() - 30 * day);
const at = (time: number) => new Date(time).toISOString();

// Ann Lee, the Owner of Acme Docs, has made and revoked many tokens over time. Once a token has
// been ended for more than 30 days the daily sweep deletes it; its story stays in the audit log.
describe('sweeping access tokens that ended more than 30 days ago', () => {
  let database: TestDatabase;
  let api: INestApplication | undefined;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    owner = await addOwner(database.getConnectionUri());
  });

  beforeEach(async () => {
    await api?.close();
    api = undefined;
    await sql('truncate access_tokens, sessions');
    await sql(emptyAuditLogSql);
  });

  afterAll(async () => {
    await api?.close();
    await database.stop();
  });

  /** Gives Ann a token named `name` straight in the database, ending at `expiresAt`. */
  const addToken = (name: string, expiresAt: string) =>
    addAccessToken(database.getConnectionUri(), owner.membershipId, {
      name,
      createdAt: '2025-06-01T00:00:00Z',
      expiresAt,
    });

  /** Marks the token `id` revoked at `revokedAt`, by Ann. */
  const revokeAt = (id: string, revokedAt: string) =>
    sql(`update access_tokens set revoked_at = '${revokedAt}', revoked_by_user_id = '${owner.userId}',
      revoked_by_name = 'Ann Lee', revoked_by_role = 'owner' where id = '${id}'`);

  /** Starts the api with its clock at `time`; it sweeps once as it starts. */
  async function startApiAt(time: Date, logger = new RecordingLogger()) {
    await api?.close();
    const clock = new TestClock();
    clock.set(time);
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      logger,
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    return logger;
  }

  const apiUrl = async () => (await api?.getUrl()) ?? '';

  /** Sends `method` to `path` on the api at `url` with `headers`, and `body` as JSON. */
  const send = (
    url: string,
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: object,
  ) =>
    fetch(`${url}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body && JSON.stringify(body),
    });

  const keptNames = async () =>
    (await sql('select name from access_tokens order by name')).map((row) => String(row.name));

  it('deletes tokens ended more than 30 days ago, keeping the ones exactly on the line and working ones', async () => {
    await addToken('Expired a moment too long ago', at(line.getTime() - 1));
    await addToken('Expired exactly 30 days ago', at(line.getTime()));
    await addToken('Expired yesterday', at(now.getTime() - day));
    const longRevoked = await addToken('Revoked a moment too long ago', '2099-01-01T00:00:00Z');
    await revokeAt(longRevoked.id, at(line.getTime() - 1));
    const lineRevoked = await addToken('Revoked exactly 30 days ago', '2099-01-01T00:00:00Z');
    await revokeAt(lineRevoked.id, at(line.getTime()));
    await addToken('Working', '2099-01-01T00:00:00Z');
    await addToken('Working until tomorrow', at(now.getTime() + day));

    await startApiAt(now);

    expect(await keptNames()).toEqual([
      'Expired exactly 30 days ago',
      'Expired yesterday',
      'Revoked exactly 30 days ago',
      'Working',
      'Working until tomorrow',
    ]);
  });

  it('deletes more ended tokens than one batch holds, logging the count and recording nothing', async () => {
    await sql(`insert into access_tokens (membership_id, name, scopes, token_hash, hint, created_at,
        expires_at)
      select '${owner.membershipId}', 'Old script ' || n, '{documents:read}', 'hash ' || n, 'abcd',
        '2025-01-01T00:00:00Z', '2025-02-01T00:00:00Z'
      from generate_series(1, 2500) as n`);
    await addToken('Working', '2099-01-01T00:00:00Z');

    const logger = await startApiAt(now);

    expect(await keptNames()).toEqual(['Working']);
    expect(logger.at('log')).toContainEqual(
      'Deleted 2500 access tokens that ended more than 30 days ago',
    );
    expect(await sql('select count(*)::int as count from audit_entries')).toEqual([{ count: 0 }]);
  });

  it("still lists a swept token's audit history by its subject and by ?accessToken=", async () => {
    await startApiAt(now);
    const url = await apiUrl();
    const cookie = await signIn(url, owner);
    const made = await send(
      url,
      'POST',
      '/api/v1/access-tokens',
      { cookie },
      {
        name: 'Backup script',
        scopes: ['tags:write'],
        expiry: { days: 30 },
        currentPassword: owner.password,
      },
    );
    expect(made.status).toBe(201);
    const { id, token } = (await made.json()) as { id: string; token: string };
    const tagged = await send(url, 'POST', '/api/v1/tags', bearer(token), { name: 'Invoices' });
    expect(tagged.status).toBe(201);
    expect((await send(url, 'DELETE', `/api/v1/access-tokens/${id}`, { cookie })).status).toBe(204);

    const logger = await startApiAt(new Date(now.getTime() + 31 * day));
    const laterUrl = await apiUrl();
    const laterCookie = await signIn(laterUrl, owner);

    expect(await keptNames()).toEqual([]);
    expect(logger.at('log')).toContainEqual(
      'Deleted 1 access tokens that ended more than 30 days ago',
    );
    const activities = async (query: string) =>
      (await readAuditLog(laterUrl, laterCookie, query)).map((entry) => entry.activity);
    expect(await activities(`subject=${id}`)).toEqual([
      'access_token.revoked',
      'access_token.created',
    ]);
    expect(await activities(`accessToken=${id}`)).toEqual(['tag.created']);
  });
});
