import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { day } from '../clock/days.js';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { addAccessToken } from '../testing/access-tokens.js';
import { emptyAuditLogSql } from '../testing/audit.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { mailEnv } from '../testing/password-resets.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, deactivateMembership } from '../testing/users.js';

/** When Mo made his tokens. */
const madeAt = new Date('2026-06-01T10:00:00.000Z');
/** When a token made for 30 days at {@link madeAt} ends. */
const endsAt = new Date(madeAt.getTime() + 30 * day);
/** The moment its reminder is due: 7 days before it ends. */
const reminderDue = new Date(endsAt.getTime() - 7 * day);

// Mo Diaz, a Member of Acme Docs, has a "Backup script" token. A week before it ends he gets one
// email saying so, so he can make a new one before his script breaks.
describe('the reminder email 7 days before an access token expires', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let api: INestApplication | undefined;
  /** Mo Diaz, a Member. */
  let member: Awaited<ReturnType<typeof addPerson>>;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    [database, mailpit] = await Promise.all([startTestDatabase(), startTestMailpit()]);
    await migrateDatabase(database.getConnectionUri());
    const { organizationId } = await addOwner(database.getConnectionUri());
    member = await addPerson(database.getConnectionUri(), organizationId, 'member');
  });

  beforeEach(async () => {
    await api?.close();
    api = undefined;
    await sql(`truncate access_tokens; update memberships set deactivated_at = null`);
    await sql(emptyAuditLogSql);
    await mailpit.clear();
  });

  afterAll(async () => {
    await api?.close();
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  /** Gives Mo a token straight in the database, made at {@link madeAt}, ending at `expiresAt`. */
  const addToken = (expiresAt = endsAt, name = 'Backup script') =>
    addAccessToken(database.getConnectionUri(), member.membershipId, {
      name,
      createdAt: madeAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });

  /** Starts the api (email on) with its clock at `at`; the reminders go out as it starts. */
  async function startApiAt(at: Date): Promise<void> {
    await api?.close();
    const clock = new TestClock();
    clock.set(at);
    api = await startApi(testApiEnv(database.getConnectionUri(), mailEnv(mailpit)), {
      logger: new RecordingLogger(),
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
  }

  const latestToMo = () => mailpit.latestTo(member.email);

  it('emails the user once, 7 days before the token ends, naming it but never holding the secret', async () => {
    const backup = await addToken();

    await startApiAt(reminderDue);

    const caught = await latestToMo();
    expect(caught?.Subject).toBe('Your access token "Backup script" ends soon');
    expect(caught?.From.Name).toBe('Acme Docs');
    expect(caught?.Text).toContain(
      `Your access token "Backup script" (pst_…${backup.hint}) for Acme Docs ends on 1 July 2026, 10:00 UTC.`,
    );
    expect(caught?.Text).toContain('https://docs.example.com/profile');
    expect(caught?.Text).not.toContain(backup.token);
    expect(caught?.HTML).not.toContain(backup.token);
  });

  it('never sends it twice, however often the sweep runs', async () => {
    await addToken();
    await startApiAt(reminderDue);
    expect(await latestToMo()).toBeDefined();
    await mailpit.clear();

    await startApiAt(new Date(reminderDue.getTime() + 60 * 60 * 1000));
    await startApiAt(new Date(endsAt.getTime() - 1000));

    expect(await latestToMo()).toBeUndefined();
  });

  it('sends nothing before the 7 days start, then sends it once they have', async () => {
    await addToken();

    await startApiAt(new Date(reminderDue.getTime() - 1000));
    expect(await latestToMo()).toBeUndefined();

    await startApiAt(new Date(reminderDue.getTime() + 2 * 60 * 60 * 1000));
    expect((await latestToMo())?.Subject).toBe('Your access token "Backup script" ends soon');
  });

  it('sends nothing for a revoked token, one already expired, or one whose membership is deactivated', async () => {
    const revoked = await addToken(endsAt, 'Revoked script');
    await sql(`update access_tokens set revoked_at = '${madeAt.toISOString()}'
      where id = '${revoked.id}'`);
    await addToken(new Date(reminderDue.getTime() - day), 'Already expired');

    await startApiAt(reminderDue);
    expect(await latestToMo()).toBeUndefined();

    await addToken(endsAt, 'Backup script');
    await deactivateMembership(database.getConnectionUri(), member.membershipId);
    await startApiAt(reminderDue);
    expect(await latestToMo()).toBeUndefined();
  });

  it('sends nothing for a token made for 7 days or less', async () => {
    await addToken(new Date(madeAt.getTime() + 7 * day), 'Seven days');
    await addToken(new Date(madeAt.getTime() + 3 * day), 'Three days');

    await startApiAt(madeAt);
    await startApiAt(new Date(madeAt.getTime() + 2 * day));

    expect(await latestToMo()).toBeUndefined();
  });

  it('writes no audit entry for the reminder or for expiry', async () => {
    await addToken();
    await addToken(new Date(madeAt.getTime() + 8 * day), 'Short script');

    await startApiAt(reminderDue);

    expect(await latestToMo()).toBeDefined();
    expect(await sql('select count(*)::int as count from audit_entries')).toEqual([{ count: 0 }]);
  });
});
