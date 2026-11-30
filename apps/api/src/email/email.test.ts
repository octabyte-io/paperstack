import { createServer, type Server, type Socket } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { MAIL_TIMEOUTS, type MailTimeouts } from '../mail/mail-sender.js';
import { startApi } from '../start-api.js';
import { startTestMailpit, type TestMailpit } from '../testing/mailpit.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, addPerson, signInAs } from '../testing/users.js';

const publicUrl = 'https://docs.example.com';
const fromAddress = 'paperstack@example.com';

/** The settings a self-hoster would put in `.env` to send through the given Mailpit. */
const mailpitEnv = (mailpit: TestMailpit): NodeJS.ProcessEnv => ({
  SMTP_HOST: mailpit.smtp.host,
  SMTP_PORT: String(mailpit.smtp.port),
  SMTP_SECURITY: 'none',
  SMTP_FROM_ADDRESS: fromAddress,
  PUBLIC_URL: publicUrl,
});

/**
 * The real api with Ann Lee (owner of Acme Docs) signed in, booted with the given settings and,
 * when given, shorter mail timeouts.
 */
async function startEmailApi(databaseUrl: string, env: NodeJS.ProcessEnv, timeouts?: MailTimeouts) {
  const logger = new RecordingLogger();
  const clock = new TestClock();
  clock.set(new Date('2026-03-01T09:05:00.000Z'));
  const api: INestApplication = await startApi(testApiEnv(databaseUrl, env), {
    logger,
    createApp: swapProviders(
      { provide: Clock, useValue: clock },
      ...(timeouts ? [{ provide: MAIL_TIMEOUTS, useValue: timeouts }] : []),
    ),
  });
  const url = await api.getUrl();
  const signedIn = await fetch(`${url}/api/v1/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'Ann@Example.com', password: 'correct horse battery staple' }),
  });
  const cookie = signedIn.headers.getSetCookie()[0]?.split(';')[0] ?? '';

  async function call(method: string, path: string, body?: unknown) {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  return {
    logger,
    url,
    /** Moves past the test-email brake's 10 minutes, so each test starts with a fresh count. */
    freshBrake: () => {
      clock.set(new Date(clock.now().getTime() + 10 * 60 * 1000));
    },
    settings: () => call('GET', '/api/v1/email'),
    sendTest: (body: unknown) => call('POST', '/api/v1/email/test', body),
    stop: () => api.close(),
  };
}

describe('sending a test email', () => {
  let database: TestDatabase;
  let mailpit: TestMailpit;
  let api: Awaited<ReturnType<typeof startEmailApi>>;
  let organizationId: string;
  const sql = (statement: string) => queryTestDatabase(database.getConnectionUri(), statement);

  beforeAll(async () => {
    [database, mailpit] = await Promise.all([startTestDatabase(), startTestMailpit()]);
    await migrateDatabase(database.getConnectionUri());
    ({ organizationId } = await addOwner(database.getConnectionUri()));
    api = await startEmailApi(database.getConnectionUri(), mailpitEnv(mailpit));
  });

  afterAll(async () => {
    await api.stop();
    await Promise.all([database.stop(), mailpit.stop()]);
  });

  beforeEach(async () => {
    await mailpit.clear();
    api.logger.entries.length = 0;
  });

  afterEach(() => {
    api.freshBrake();
  });

  it('sends the test email from the organization to the address given', async () => {
    const answer = await api.sendTest({ to: 'it@example.com' });

    expect(answer).toEqual({ status: 200, body: { to: 'it@example.com' } });
    const email = await mailpit.latestTo('it@example.com');
    expect(email?.From).toEqual({ Name: 'Acme Docs', Address: fromAddress });
    expect(email?.Subject).toBe('Test email from PaperStack');
    expect(email?.Text).toBe(
      [
        'Acme Docs',
        '',
        'Email is working',
        '',
        'This is a test email from PaperStack for Acme Docs. If you can read this, outgoing email is set up correctly. Sent by Ann Lee on 1 March 2026, 09:05 UTC.',
        '',
        'Open PaperStack:',
        publicUrl,
        '',
        '--',
        'Sent by PaperStack for Acme Docs.',
        publicUrl,
        '',
      ].join('\n'),
    );
    expect(email?.HTML).toContain('Email is working');
    expect(email?.HTML).toContain('Sent by Ann Lee on 1 March 2026, 09:05 UTC.');
    expect(email?.HTML).toContain(`<a href="${publicUrl}"`);
    expect(email?.HTML).toContain('Button not working? Copy this link:');
    expect(email?.HTML).toContain('Sent by PaperStack for Acme Docs.');
  });

  it('escapes the organization and user names in the HTML', async () => {
    await sql(`update organizations set name = 'Acme <b>&</b> "Docs"'`);
    await sql(`update users set name = 'Ann <i>Lee</i>'`);
    try {
      await api.sendTest({ to: 'it@example.com' });
    } finally {
      await sql(`update organizations set name = 'Acme Docs'`);
      await sql(`update users set name = 'Ann Lee'`);
    }

    const email = await mailpit.latestTo('it@example.com');
    expect(email?.From.Name).toBe('Acme <b>&</b> "Docs"');
    expect(email?.HTML).not.toContain('<b>');
    expect(email?.HTML).not.toContain('<i>');
    expect(email?.HTML).toContain(
      'Sent by PaperStack for Acme &lt;b&gt;&amp;&lt;/b&gt; &quot;Docs&quot;.',
    );
    expect(email?.HTML).toContain('Sent by Ann &lt;i&gt;Lee&lt;/i&gt; on');
  });

  it('logs one line per test email with its kind and outcome, never the address or the body', async () => {
    await api.sendTest({ to: 'it@example.com' });

    expect(api.logger.entries.map((entry) => entry.message).join('\n')).not.toContain(
      'it@example.com',
    );
    const lines = api.logger.entries.filter((entry) => entry.message.startsWith('Email test'));
    expect(lines).toEqual([{ level: 'log', message: 'Email test to an unknown address: sent' }]);
    expect(api.logger.entries.map((entry) => entry.message).join('\n')).not.toContain(
      'Email is working',
    );
  });

  it('refuses a body with unknown fields or an address that is not one', async () => {
    const extra = await api.sendTest({ to: 'it@example.com', cc: 'boss@example.com' });
    const notAnAddress = await api.sendTest({ to: 'not an address' });

    expect(extra.status).toBe(400);
    expect(extra.body.code).toBe('validation_failed');
    expect(notAnAddress.status).toBe(400);
    expect(notAnAddress.body.errors).toMatchObject([{ field: 'to' }]);
    expect(await mailpit.latestTo('it@example.com')).toBeUndefined();
  });

  it('answers a Member 403 not_allowed on both, never naming the action or role', async () => {
    const member = await addPerson(database.getConnectionUri(), organizationId, 'member');
    const cookie = await signInAs(api.url, member.email, member.password);
    const notAllowed = {
      type: 'about:blank',
      title: 'Forbidden',
      status: 403,
      code: 'not_allowed',
      detail: "Your role doesn't allow this.",
    };

    const settings = await fetch(`${api.url}/api/v1/email`, { headers: { cookie } });
    const test = await fetch(`${api.url}/api/v1/email/test`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ to: 'it@example.com' }),
    });

    expect({ status: settings.status, body: await settings.json() }).toEqual({
      status: 403,
      body: notAllowed,
    });
    expect({ status: test.status, body: await test.json() }).toEqual({
      status: 403,
      body: notAllowed,
    });
    expect(await mailpit.latestTo('it@example.com')).toBeUndefined();
  });

  it('shows the settings in use, the organization as the sender name', async () => {
    expect(await api.settings()).toEqual({
      status: 200,
      body: {
        setUp: true,
        settings: {
          host: mailpit.smtp.host,
          security: 'none',
          port: mailpit.smtp.port,
          portIsDefault: false,
          username: null,
          passwordSet: false,
          fromName: 'Acme Docs',
          fromAddress,
          tlsSkipVerify: false,
          publicUrl,
        },
      },
    });
  });
});

describe('email settings with a username and password', () => {
  let database: TestDatabase;
  let api: Awaited<ReturnType<typeof startEmailApi>>;
  const password = 'mail-server-secret-1234';

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    await addOwner(database.getConnectionUri());
    api = await startEmailApi(database.getConnectionUri(), {
      SMTP_HOST: 'smtp.example.com',
      SMTP_USERNAME: 'docs@example.com',
      SMTP_PASSWORD: password,
      SMTP_FROM_ADDRESS: fromAddress,
      SMTP_TLS_SKIP_VERIFY: 'true',
      PUBLIC_URL: publicUrl,
    });
  });

  afterAll(async () => {
    await api.stop();
    await database.stop();
  });

  it('says a password is set without ever showing it', async () => {
    const answer = await api.settings();

    expect(answer).toEqual({
      status: 200,
      body: {
        setUp: true,
        settings: {
          host: 'smtp.example.com',
          security: 'starttls',
          port: 587,
          portIsDefault: true,
          username: 'docs@example.com',
          passwordSet: true,
          fromName: 'Acme Docs',
          fromAddress,
          tlsSkipVerify: true,
          publicUrl,
        },
      },
    });
    expect(JSON.stringify(answer)).not.toContain(password);
    expect(api.logger.entries.map((entry) => entry.message).join('\n')).not.toContain(password);
  });
});

describe('email when it is not set up', () => {
  let database: TestDatabase;
  let api: Awaited<ReturnType<typeof startEmailApi>>;

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    await addOwner(database.getConnectionUri());
    api = await startEmailApi(database.getConnectionUri(), {});
  });

  afterAll(async () => {
    await api.stop();
    await database.stop();
  });

  it('says email is not set up', async () => {
    expect(await api.settings()).toEqual({ status: 200, body: { setUp: false } });
  });

  it('refuses a test email with 409 email_not_set_up and logs it', async () => {
    const answer = await api.sendTest({ to: 'it@example.com' });

    expect(answer).toEqual({
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'email_not_set_up',
        detail: "Email isn't set up.",
      },
    });
    expect(api.logger.at('warn')).toContain('Email test to an unknown address: not set up');
  });
});

describe('email while the mail server is down', () => {
  let database: TestDatabase;
  let api: Awaited<ReturnType<typeof startEmailApi>>;

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
    await addOwner(database.getConnectionUri());
    // Port 9 (discard) on this machine: nothing listens there.
    api = await startEmailApi(database.getConnectionUri(), {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '9',
      SMTP_SECURITY: 'none',
      SMTP_FROM_ADDRESS: fromAddress,
      PUBLIC_URL: publicUrl,
    });
  });

  afterAll(async () => {
    await api.stop();
    await database.stop();
  });

  it('keeps the api ready, with no mail check', async () => {
    const response = await fetch(`${api.url}/api/ready`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      checks: { database: 'ok', storage: 'ok', queue: 'ok' },
    });
  });
});

describe('a test email that fails', () => {
  const password = 'right-mail-password-1234';
  let database: TestDatabase;
  let plain: TestMailpit;
  let needsPassword: TestMailpit;
  let selfSigned: TestMailpit;
  const running: Awaited<ReturnType<typeof startEmailApi>>[] = [];

  /** The real api booted with the settings for `mailpit`, changed by `env`. */
  async function apiWith(mailpit: TestMailpit, env: NodeJS.ProcessEnv) {
    const api = await startEmailApi(database.getConnectionUri(), {
      ...mailpitEnv(mailpit),
      ...env,
    });
    running.push(api);
    return api;
  }

  /** The answer to a failed send: a short detail and the reason, nothing more. */
  const failedWith = (reason: string) => ({
    status: 502,
    body: {
      type: 'about:blank',
      title: 'Bad Gateway',
      status: 502,
      code: 'email_send_failed',
      detail: "The test email couldn't be sent.",
      reason,
    },
  });

  beforeAll(async () => {
    [database, plain, needsPassword, selfSigned] = await Promise.all([
      startTestDatabase(),
      startTestMailpit(),
      startTestMailpit({
        MP_SMTP_AUTH: `docs@example.com:${password}`,
        MP_SMTP_AUTH_ALLOW_INSECURE: 'true',
      }),
      startTestMailpit({
        MP_SMTP_TLS_CERT: 'sans:mail.example.com',
        MP_SMTP_TLS_KEY: 'sans:mail.example.com',
        MP_SMTP_REQUIRE_STARTTLS: 'true',
      }),
    ]);
    await migrateDatabase(database.getConnectionUri());
    await addOwner(database.getConnectionUri());
  });

  afterAll(async () => {
    await Promise.all(running.map((api) => api.stop()));
    await Promise.all([database.stop(), plain.stop(), needsPassword.stop(), selfSigned.stop()]);
  });

  it('sends when the username and password the server needs are right', async () => {
    const api = await apiWith(needsPassword, {
      SMTP_USERNAME: 'docs@example.com',
      SMTP_PASSWORD: password,
    });

    expect((await api.sendTest({ to: 'it@example.com' })).status).toBe(200);
    expect(await needsPassword.latestTo('it@example.com')).toBeDefined();
  });

  it('says credentials_rejected for a wrong password, the raw error only in the log', async () => {
    const wrong = 'wrong-mail-password-5678';
    const api = await apiWith(needsPassword, {
      SMTP_USERNAME: 'docs@example.com',
      SMTP_PASSWORD: wrong,
    });

    const answer = await api.sendTest({ to: 'it@example.com' });

    expect(answer).toEqual(failedWith('credentials_rejected'));
    expect(api.logger.at('error')).toEqual([
      expect.stringMatching(
        /^Email test to an unknown address: failed \(credentials_rejected\): EAUTH .+/,
      ),
    ]);
    expect(JSON.stringify(answer)).not.toContain(needsPassword.smtp.host);
    expect(JSON.stringify(answer)).not.toContain('EAUTH');
    expect(api.logger.entries.map((entry) => entry.message).join('\n')).not.toContain(wrong);
  });

  it('says refused when the server needs a username and password that are not set', async () => {
    const api = await apiWith(needsPassword, {});

    expect(await api.sendTest({ to: 'it@example.com' })).toEqual(failedWith('refused'));
    expect(api.logger.at('error')).toEqual([
      expect.stringMatching(/^Email test to an unknown address: failed \(refused\): /),
    ]);
    expect(api.logger.entries.map((entry) => entry.message).join('\n')).not.toContain('@');
  });

  it('says security_mismatch for a self-signed certificate, and sends when told to skip the check', async () => {
    const checked = await apiWith(selfSigned, { SMTP_SECURITY: 'starttls' });
    const skipped = await apiWith(selfSigned, {
      SMTP_SECURITY: 'starttls',
      SMTP_TLS_SKIP_VERIFY: 'true',
    });

    expect(await checked.sendTest({ to: 'it@example.com' })).toEqual(
      failedWith('security_mismatch'),
    );
    expect((await skipped.sendTest({ to: 'it@example.com' })).status).toBe(200);
  });

  it('says security_mismatch for tls against a plain port', async () => {
    const api = await apiWith(plain, { SMTP_SECURITY: 'tls' });

    expect(await api.sendTest({ to: 'it@example.com' })).toEqual(failedWith('security_mismatch'));
  });

  it('says unreachable when nothing listens on the port, naming no host or code', async () => {
    // Port 9 (discard) on this machine: nothing listens there.
    const api = await apiWith(plain, { SMTP_HOST: '127.0.0.1', SMTP_PORT: '9' });

    const answer = await api.sendTest({ to: 'it@example.com' });

    expect(answer).toEqual(failedWith('unreachable'));
    expect(JSON.stringify(answer)).not.toContain('127.0.0.1');
    expect(JSON.stringify(answer)).not.toContain('ECONNREFUSED');
  });
});

/**
 * A mail server that greets and then never finishes: it answers the greeting reply one line at a
 * time, a line every 100 ms, forever. Data keeps flowing, so only the whole-send cap can stop it.
 */
async function startDrippingServer(): Promise<{ port: number; stop: () => Promise<void> }> {
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.write('220 slow.example.com ESMTP\r\n');
    socket.once('data', () => {
      const drip = setInterval(() => socket.write('250-still thinking\r\n'), 100);
      socket.on('close', () => {
        clearInterval(drip);
        sockets.delete(socket);
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No port');
  return {
    port: address.port,
    stop: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
}

describe('a test email to a mail server that never finishes', () => {
  let database: TestDatabase;
  let slow: Awaited<ReturnType<typeof startDrippingServer>>;
  let api: Awaited<ReturnType<typeof startEmailApi>>;

  beforeAll(async () => {
    [database, slow] = await Promise.all([startTestDatabase(), startDrippingServer()]);
    await migrateDatabase(database.getConnectionUri());
    await addOwner(database.getConnectionUri());
    api = await startEmailApi(
      database.getConnectionUri(),
      {
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(slow.port),
        SMTP_SECURITY: 'none',
        SMTP_FROM_ADDRESS: fromAddress,
        PUBLIC_URL: publicUrl,
      },
      { connectMs: 1_000, sendMs: 1_500 },
    );
  });

  afterAll(async () => {
    await api.stop();
    await Promise.all([database.stop(), slow.stop()]);
  });

  it('gives up with timed_out once the whole send runs past its cap', async () => {
    const started = performance.now();

    const answer = await api.sendTest({ to: 'it@example.com' });

    expect(answer.status).toBe(502);
    expect(answer.body.reason).toBe('timed_out');
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(api.logger.at('error')).toEqual([
      expect.stringMatching(/^Email test to an unknown address: failed \(timed_out\)/),
    ]);
  });
});
