import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../database/migrate.js';
import { startApi } from '../start-api.js';
import { lookUpResetLink, publicUrl, resetLinkDead } from '../testing/password-resets.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { addOwner, addPerson, deactivateMembership, signIn } from '../testing/users.js';
import { emptyDatabaseSql, readAuditLog } from '../testing/audit.js';
import { runCommand as paperstack } from '../testing/fake-terminal.js';

/** The token at the end of a printed reset link on `address`. */
function tokenIn(line: string | undefined, address: string): string {
  const prefix = `${address}/reset-password#`;
  if (!line?.startsWith(prefix)) throw new Error(`Not a reset link on ${address}: ${String(line)}`);
  return line.slice(prefix.length);
}

describe('paperstack reset-password', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let env: NodeJS.ProcessEnv;
  const logger = new RecordingLogger();
  let owner: Awaited<ReturnType<typeof addOwner>>;

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    env = testApiEnv(database.getConnectionUri(), { PUBLIC_URL: publicUrl });
    api = await startApi(env, { logger, createApp: swapProviders() });
    url = await api.getUrl();
  });

  beforeEach(async () => {
    await queryTestDatabase(database.getConnectionUri(), emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('prints a reset link that works, for an email in any case, and nothing else', async () => {
    const ran = await paperstack(['reset-password', ' ann@EXAMPLE.com '], env);

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    expect(ran.out).toHaveLength(2);
    expect(ran.out[0]).toBe('Reset link for Ann@Example.com (works once, for 1 hour):');
    const token = tokenIn(ran.out[1], publicUrl);
    expect((await lookUpResetLink(url, token)).body).toEqual({ email: 'Ann@Example.com' });
    expect(logger.entries.map((entry) => entry.message).join('\n')).not.toContain(token);
  });

  it('records user.reset_link_printed by System from the command line, about the person, in their organization', async () => {
    await paperstack(['reset-password', 'ann@example.com'], env);

    // Signing in to read the log records the sign-in too, after the printed link.
    const entries = await readAuditLog(url, await signIn(url, owner));

    expect(entries.map(({ activity }) => activity)).toEqual([
      'user.signed_in',
      'user.reset_link_printed',
    ]);
    expect(entries[1]).toMatchObject({
      doer: { kind: 'system', userId: null, name: null, email: null },
      subject: { kind: 'person', id: owner.userId, name: 'Ann Lee' },
      details: {},
      fromCommandLine: true,
      ip: null,
      userAgent: null,
    });
    expect(entries[0]).toMatchObject({ fromCommandLine: false });
  });

  it('records nothing when it makes no link', async () => {
    await paperstack(['reset-password', 'nobody@example.com'], env);

    expect(
      await queryTestDatabase(database.getConnectionUri(), 'select 1 from audit_entries'),
    ).toEqual([]);
  });

  it('replaces an older link, and changes neither the password nor any session', async () => {
    const mo = await addPerson(database.getConnectionUri(), owner.organizationId, 'viewer');
    const cookie = await signIn(url, mo);

    const older = tokenIn((await paperstack(['reset-password', mo.email], env)).out[1], publicUrl);
    const newer = tokenIn((await paperstack(['reset-password', mo.email], env)).out[1], publicUrl);

    expect(await lookUpResetLink(url, older)).toEqual(resetLinkDead);
    expect((await lookUpResetLink(url, newer)).body).toEqual({ email: mo.email });
    const session = await fetch(`${url}/api/v1/me`, { headers: { cookie } });
    expect(session.status).toBe(200);
    await expect(signIn(url, mo)).resolves.not.toBe('');
  });

  it('refuses an unknown email with an error', async () => {
    expect(await paperstack(['reset-password', 'nobody@example.com'], env)).toEqual({
      code: 1,
      out: [],
      err: ['No user with the email nobody@example.com.'],
    });
  });

  it('refuses a deactivated user with an error, making no link', async () => {
    const mo = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
    await deactivateMembership(database.getConnectionUri(), mo.membershipId);

    expect(await paperstack(['reset-password', 'MO@example.com'], env)).toEqual({
      code: 1,
      out: [],
      err: [
        "mo@example.com is deactivated, so a reset link wouldn't let them in. Reactivate them first.",
      ],
    });
    expect(
      await queryTestDatabase(database.getConnectionUri(), 'select 1 from password_resets'),
    ).toEqual([]);
  });

  it('without PUBLIC_URL, prints a link on http://localhost:3000 and says to swap the address', async () => {
    const withoutPublicUrl = { ...env, PUBLIC_URL: undefined };

    const ran = await paperstack(['reset-password', owner.email], withoutPublicUrl);

    expect(ran.code).toBe(0);
    expect(ran.out).toHaveLength(3);
    const token = tokenIn(ran.out[1], 'http://localhost:3000');
    expect(ran.out[2]).toBe(
      "PUBLIC_URL isn't set, so this link assumes http://localhost:3000. If you open PaperStack on another address, put that address in front of /reset-password#… instead.",
    );
    expect((await lookUpResetLink(url, token)).status).toBe(200);
  });

  it('under --json, prints only { email, link }, and the link works', async () => {
    const ran = await paperstack(['reset-password', 'ann@EXAMPLE.com', '--json'], env);

    expect(ran.code).toBe(0);
    expect(ran.err).toEqual([]);
    expect(ran.out).toHaveLength(1);
    const printed = JSON.parse(ran.out[0] ?? '') as { email: string; link: string };
    expect(Object.keys(printed)).toEqual(['email', 'link']);
    expect(printed.email).toBe('Ann@Example.com');
    const token = tokenIn(printed.link, publicUrl);
    expect((await lookUpResetLink(url, token)).body).toEqual({ email: 'Ann@Example.com' });
  });

  it('under --json without PUBLIC_URL, puts the note on standard error', async () => {
    const ran = await paperstack(['--json', 'reset-password', owner.email], {
      ...env,
      PUBLIC_URL: undefined,
    });

    expect(ran.code).toBe(0);
    tokenIn((JSON.parse(ran.out[0] ?? '') as { link: string }).link, 'http://localhost:3000');
    expect(ran.err).toEqual([
      "PUBLIC_URL isn't set, so this link assumes http://localhost:3000. If you open PaperStack on another address, put that address in front of /reset-password#… instead.",
    ]);
  });

  it('under --json, prints each failure as a JSON error with its code on standard error only', async () => {
    const mo = await addPerson(database.getConnectionUri(), owner.organizationId, 'member');
    await deactivateMembership(database.getConnectionUri(), mo.membershipId);
    const failure = (code: string, detail: string) => ({
      code: 1,
      out: [],
      err: [JSON.stringify({ code, detail })],
    });

    expect(await paperstack(['reset-password', 'nobody@example.com', '--json'], env)).toEqual(
      failure('user_not_found', 'No user with the email nobody@example.com.'),
    );
    expect(await paperstack(['reset-password', mo.email, '--json'], env)).toEqual(
      failure(
        'user_deactivated',
        "mo@example.com is deactivated, so a reset link wouldn't let them in. Reactivate them first.",
      ),
    );
    expect(
      await paperstack(['reset-password', owner.email, '--json'], {
        ...env,
        DATABASE_URL: undefined,
      }),
    ).toEqual(failure('invalid_settings', 'Invalid settings:\n  - DATABASE_URL: is required'));
  });

  it('lists every bad setting with an error, as the api does at start', async () => {
    const ran = await paperstack(['reset-password', owner.email], {
      ...env,
      DATABASE_URL: undefined,
    });

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: ['Invalid settings:\n  - DATABASE_URL: is required'],
    });
  });

  it('refuses to run without a valid SECRETS_KEY, saying how to make one, and makes no link', async () => {
    const ran = await paperstack(['reset-password', owner.email], { ...env, SECRETS_KEY: 'abc' });

    expect(ran).toEqual({
      code: 1,
      out: [],
      err: [
        'Invalid settings:\n  - SECRETS_KEY: must be exactly 64 hex characters: make one with `openssl rand -hex 32`',
      ],
    });
    expect(await readAuditLog(url, await signIn(url, owner))).toHaveLength(1);
  });
});
