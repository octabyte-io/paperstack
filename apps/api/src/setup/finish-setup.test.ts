import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../database/migrate.js';
import { verifyPassword } from '../passwords/password-hash.js';
import { startApi } from '../start-api.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { swapProviders } from '../testing/swap-providers.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { SetupCode } from './setup-code.js';
import { emptyDatabaseSql, readAuditLog, readEntriesWithEvents } from '../testing/audit.js';
import { signInAs } from '../testing/users.js';

const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown;

describe('POST /api/v1/setup', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let logger: RecordingLogger;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  async function boot(): Promise<void> {
    logger = new RecordingLogger();
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      logger,
      createApp: swapProviders(),
    });
  }

  /** The code the running api made at boot, read from its in-memory service. */
  const setupCode = () => api.get(SetupCode).shown;

  const validInput = () => ({
    organizationName: '  Acme Docs  ',
    ownerName: ' Ann Lee ',
    email: ' Ann@Example.com ',
    password: 'correct horse battery staple',
    setupCode: setupCode(),
  });

  async function post(body: unknown, headers: Record<string, string> = {}) {
    const response = await fetch(`${await api.getUrl()}/api/v1/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  async function isDone(): Promise<unknown> {
    const response = await fetch(`${await api.getUrl()}/api/v1/setup`);
    return ((await response.json()) as { done: unknown }).done;
  }

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
  });

  // Every test starts from a fresh install: empty tables, then a newly booted api.
  beforeEach(async () => {
    await sql(emptyDatabaseSql);
    await boot();
  });

  afterEach(async () => {
    await api.close();
  });

  afterAll(async () => {
    await database.stop();
  });

  it('makes a setup code at boot and logs it once', () => {
    expect(setupCode()).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    expect(logger.at('log').filter((line) => line.includes('Setup code'))).toEqual([
      `Setup code: ${String(setupCode())} (enter it on the setup page; it changes when the api restarts)`,
    ]);
  });

  it('creates the organization and its owner, answering 201 with its slug and without the password hash', async () => {
    const response = await post(validInput());

    expect(response).toEqual({
      status: 201,
      body: {
        organization: { id: uuid, name: 'Acme Docs', slug: 'acme-docs' },
        owner: { id: uuid, name: 'Ann Lee', email: 'Ann@Example.com' },
      },
    });
    expect(await isDone()).toBe(true);
  });

  it('stores the password as a PHC Argon2id string that verifies', async () => {
    await post(validInput());

    const [owner] = await sql(`select password_hash from users`);
    const stored = String(owner?.password_hash);
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(stored, 'correct horse battery staple')).toBe(true);
  });

  it('records organization.set_up by the new owner, with the IP and browser of the request', async () => {
    const userAgent = 'Mozilla/5.0 (X11; Linux x86_64; rv:142.0) Gecko/20100101 Firefox/142.0';
    // The test stands in for web, the one hop the api believes: it hands over the visitor's IP.
    const { body } = await post(validInput(), {
      'x-forwarded-for': '203.0.113.7',
      'user-agent': userAgent,
    });
    const { organization, owner } = body as Record<string, { id: string }>;
    const cookie = await signInAs(
      await api.getUrl(),
      'Ann@Example.com',
      'correct horse battery staple',
    );

    const entries = await readAuditLog(await api.getUrl(), cookie);

    expect(entries.find(({ activity }) => activity === 'organization.set_up')).toMatchObject({
      doer: { kind: 'person', userId: owner?.id, name: 'Ann Lee', email: 'Ann@Example.com' },
      subject: { kind: 'organization', id: organization?.id, name: 'Acme Docs' },
      details: { slug: 'acme-docs' },
      ip: '203.0.113.7',
      userAgent,
      browser: 'Firefox',
      os: 'Linux',
    });
  });

  it('sends organization.created by the new owner about the organization, with no data', async () => {
    const { body } = await post(validInput());
    const { organization, owner } = body as Record<string, { id: string }>;
    const cookie = await signInAs(
      await api.getUrl(),
      'Ann@Example.com',
      'correct horse battery staple',
    );

    const entries = await readEntriesWithEvents(await api.getUrl(), cookie);

    expect(entries.find(({ activity }) => activity === 'organization.set_up')?.event).toMatchObject(
      {
        name: 'organization.created',
        version: 1,
        organizationId: organization?.id,
        doer: { kind: 'person', userId: owner?.id },
        subject: { kind: 'organization', id: organization?.id },
        data: {},
      },
    );
  });

  it('answers 409 once setup is done, before reading any input', async () => {
    await post(validInput());

    expect(await post({ unexpected: true })).toMatchObject({
      status: 409,
      body: { status: 409, code: 'setup_already_done' },
    });
  });

  it('makes and logs no setup code when the api boots with an organization already there', async () => {
    await post(validInput());
    await api.close();
    await boot();

    expect(setupCode()).toBeUndefined();
    expect(logger.entries.filter(({ message }) => message.includes('Setup code'))).toEqual([]);
    expect((await post(validInput())).status).toBe(409);
  });

  it('answers 400 listing every bad field at once, the setup code and unknown fields included', async () => {
    const response = await post({
      organizationName: '   ',
      ownerName: 'x'.repeat(101),
      email: `${'a'.repeat(250)}@x.com`,
      password: 'x'.repeat(129),
      nickname: 'Annie',
    });

    expect(response).toMatchObject({ status: 400, body: { code: 'validation_failed' } });
    expect(response.body.errors).toEqual(
      expect.arrayContaining([
        { field: 'organizationName', message: 'Required.' },
        { field: 'ownerName', message: 'Must be at most 100 characters.' },
        { field: 'email', message: 'Must be at most 254 characters.' },
        { field: 'password', message: 'Must be at most 128 characters.' },
        { field: 'setupCode', message: 'Required.' },
        { field: 'nickname', message: 'Unknown field.' },
      ]),
    );
    expect(response.body.errors).toHaveLength(6);
    expect(await isDone()).toBe(false);
  });

  it('says Required. for every empty field, blank after trimming included', async () => {
    const response = await post({
      organizationName: '',
      ownerName: '  ',
      email: ' ',
      password: '',
      setupCode: '',
    });

    expect(response.body.errors).toEqual(
      expect.arrayContaining(
        ['organizationName', 'ownerName', 'email', 'password', 'setupCode'].map((field) => ({
          field,
          message: 'Required.',
        })),
      ),
    );
    expect(response.body.errors).toHaveLength(5);
  });

  it('refuses a password shorter than 12 characters', async () => {
    const response = await post({ ...validInput(), password: 'x'.repeat(11) });

    expect(response.body.errors).toEqual([
      { field: 'password', message: 'Must be at least 12 characters.' },
    ]);
  });

  describe('password rules', () => {
    const passwordErrors = async (password: string, changes: Record<string, string> = {}) =>
      (await post({ ...validInput(), ...changes, password })).body.errors;

    it('refuses a common password from the blocklist, whatever its case', async () => {
      expect(await passwordErrors('QWERTY123456')).toEqual([
        { field: 'password', message: 'Too common. Choose something harder to guess.' },
      ]);
    });

    it('counts characters, so 11 emoji are too short', async () => {
      expect(await passwordErrors('🔒'.repeat(11))).toEqual([
        { field: 'password', message: 'Must be at least 12 characters.' },
      ]);
    });

    it('counts characters, so 128 emoji fit and 129 are too long', async () => {
      expect(await passwordErrors('🔒'.repeat(129))).toEqual([
        { field: 'password', message: 'Must be at most 128 characters.' },
      ]);
      expect((await post({ ...validInput(), password: '🔒'.repeat(128) })).status).toBe(201);
    });

    it('normalizes first (NFKC), so 12 letters with combining accents make only 6 characters', async () => {
      expect(await passwordErrors('e\u0301'.repeat(6))).toEqual([
        { field: 'password', message: 'Must be at least 12 characters.' },
      ]);
    });

    it('normalizes first (NFKC), so 4 ligatures make 12 characters', async () => {
      expect((await post({ ...validInput(), password: '\uFB03'.repeat(4) })).status).toBe(201);
    });

    it('normalizes first (NFKC), so full-width letters still match the blocklist', async () => {
      expect(await passwordErrors('ｑｗｅｒｔｙ１２３４５６')).toEqual([
        { field: 'password', message: 'Too common. Choose something harder to guess.' },
      ]);
    });

    it('refuses the email as the password, whatever its case', async () => {
      expect(await passwordErrors('ann@example.COM')).toEqual([
        { field: 'password', message: 'Must not be the same as the email.' },
      ]);
    });

    it('refuses the organization name as the password, listed alongside other bad fields', async () => {
      const errors = await passwordErrors('ACME DOCUMENTS LTD', {
        organizationName: 'Acme Documents Ltd',
        ownerName: '',
      });

      expect(errors).toEqual(
        expect.arrayContaining([
          { field: 'password', message: 'Must not be the same as the organization name.' },
          { field: 'ownerName', message: 'Required.' },
        ]),
      );
      expect(errors).toHaveLength(2);
    });

    it('accepts a long passphrase with spaces and emoji', async () => {
      const password = '  my cat 🐈 sleeps on the warm laptop at noon ☀️  ';

      expect((await post({ ...validInput(), password })).status).toBe(201);
      const [owner] = await sql(`select password_hash from users`);
      expect(await verifyPassword(String(owner?.password_hash), password)).toBe(true);
    });
  });

  it('answers 403 to a wrong code, logging a warning without the client IP, and saves nothing', async () => {
    const response = await post(
      { ...validInput(), setupCode: 'ABCD-EFGH' },
      { 'x-forwarded-for': '203.0.113.7' },
    );

    expect(response).toMatchObject({
      status: 403,
      body: {
        code: 'setup_code_invalid',
        detail:
          "That code doesn't match. Copy it again from the api log; it changes when the api restarts.",
      },
    });
    expect(logger.at('warn')).toEqual(['Wrong setup code entered']);
    expect(await isDone()).toBe(false);
    expect(await sql('select count(*)::int as count from audit_entries')).toEqual([{ count: 0 }]);
  });

  it('accepts the right code whatever its case, spaces or dashes', async () => {
    const typed = ` ${String(setupCode()).toLowerCase().replace('-', ' - ')} `;

    expect((await post({ ...validInput(), setupCode: typed })).status).toBe(201);
  });

  it('refuses an owner email that differs from an existing user only by case', async () => {
    await sql(`insert into users (name, email) values ('Ann', 'ann@example.COM')`);

    expect(await post(validInput())).toMatchObject({
      status: 400,
      body: {
        code: 'validation_failed',
        errors: [{ field: 'email', message: 'A user with this email already exists.' }],
      },
    });
  });

  it('saves nothing when it fails partway, leaving no organization without an owner', async () => {
    // The organization is created first; the owner then fails on the duplicate email.
    await sql(`insert into users (name, email) values ('Ann', 'ann@example.com')`);
    await post(validInput());

    expect(await sql(`select count(*)::int as count from organizations`)).toEqual([{ count: 0 }]);
    expect(await sql(`select count(*)::int as count from memberships`)).toEqual([{ count: 0 }]);
    expect(await isDone()).toBe(false);
  });

  it('creates exactly one organization when several attempts arrive at once', async () => {
    const attempts = await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map((who) => post({ ...validInput(), email: `${who}@x.com` })),
    );

    expect(attempts.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(await sql(`select count(*)::int as count from organizations`)).toEqual([{ count: 1 }]);
    expect(await sql(`select role from memberships`)).toEqual([{ role: 'owner' }]);
  });
});
