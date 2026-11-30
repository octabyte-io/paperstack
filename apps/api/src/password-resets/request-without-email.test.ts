import { createServer, type Server, type Socket } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Clock } from '../clock/clock.js';
import { migrateDatabase } from '../database/migrate.js';
import { MAIL_TIMEOUTS, type MailTimeouts } from '../mail/mail-sender.js';
import { startApi } from '../start-api.js';
import {
  askForResetLink,
  completeReset,
  lookUpResetLink,
  mailEnv,
  makeTestResetLink,
  waitForLogLine,
} from '../testing/password-resets.js';
import { queryTestDatabase, startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { addOwner, signInAs } from '../testing/users.js';
import { emptyDatabaseSql } from '../testing/audit.js';

const minutes = (count: number) => count * 60 * 1000;

describe('asking for a reset link while email is not set up', () => {
  let database: TestDatabase;
  let api: INestApplication;
  let url: string;
  let logger: RecordingLogger;
  let owner: Awaited<ReturnType<typeof addOwner>>;
  const clock = new TestClock();
  const ask = (email: unknown, ip?: string) => askForResetLink(url, email, ip);

  beforeAll(async () => {
    database = await startTestDatabase();
    await migrateDatabase(database.getConnectionUri());
  });

  // A fresh api per test, so each starts with empty brake counts.
  beforeEach(async () => {
    clock.set(new Date('2026-05-04T10:00:00.000Z'));
    await queryTestDatabase(database.getConnectionUri(), emptyDatabaseSql);
    owner = await addOwner(database.getConnectionUri());
    logger = new RecordingLogger();
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      logger,
      createApp: swapProviders({ provide: Clock, useValue: clock }),
    });
    url = await api.getUrl();
  });

  afterEach(async () => {
    await api.close();
  });

  afterAll(async () => {
    await database.stop();
  });

  it('answers 409 email_not_set_up for any email, and logs that someone asked', async () => {
    const notSetUp = {
      status: 409,
      retryAfter: null,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'email_not_set_up',
        detail: "Email isn't set up.",
      },
    };

    expect(await ask(owner.email)).toEqual(notSetUp);
    expect(await ask('nobody@example.com')).toEqual(notSetUp);
    expect(logger.at('warn')).toEqual([
      "Reset asked while email isn't set up",
      "Reset asked while email isn't set up",
    ]);
  });

  it('still looks up and completes a link made on the server, only logging the skipped notice', async () => {
    const token = await makeTestResetLink(database.getConnectionUri(), owner.userId, clock.now());

    expect((await lookUpResetLink(url, token)).body).toEqual({ email: 'Ann@Example.com' });
    const password = 'a brand new sentence here';
    expect((await completeReset(url, { token, password })).status).toBe(204);

    expect(
      await waitForLogLine(logger, `Password changed for user ${owner.userId}: notice skipped`),
    ).toBe(`Password changed for user ${owner.userId}: notice skipped: email not set up`);
    await expect(signInAs(url, owner.email, password)).resolves.not.toBe('');
  });

  describe('the brake per IP', () => {
    const tooManyTries = {
      status: 429,
      retryAfter: '900',
      body: {
        type: 'about:blank',
        title: 'Too Many Requests',
        status: 429,
        code: 'too_many_attempts',
        detail: 'Too many tries. Try again in a few minutes.',
      },
    };

    it('pauses an IP on its 31st try in 15 minutes, malformed ones too; another IP is unaffected', async () => {
      for (let i = 0; i < 15; i++) {
        expect((await ask(`person${String(i)}@example.com`, '192.0.2.10')).status).toBe(409);
        expect((await ask('not an email', '192.0.2.10')).status).toBe(400);
      }

      expect(await ask(owner.email, '192.0.2.10')).toEqual(tooManyTries);
      expect(logger.at('warn')).toContain(
        'Reset links paused for 15 minutes for one IP address after too many tries',
      );
      expect((await ask(owner.email, '192.0.2.11')).status).toBe(409);

      clock.set(new Date(clock.now().getTime() + minutes(15)));
      expect((await ask(owner.email, '192.0.2.10')).status).toBe(409);
    });

    it('counts asking, looking up and completing together', async () => {
      const ip = '192.0.2.30';
      for (let i = 0; i < 10; i++) {
        await ask(owner.email, ip);
        await lookUpResetLink(url, 'made-up', ip);
        await completeReset(url, { token: 'made-up' }, { ip });
      }

      expect(await lookUpResetLink(url, 'made-up', ip)).toEqual(tooManyTries);
      expect((await completeReset(url, { token: 'made-up' }, { ip })).status).toBe(429);
    });

    it('keeps its count apart from sign-in, both ways', async () => {
      for (let i = 0; i < 30; i++) await ask('not an email', '192.0.2.20');
      expect((await ask(owner.email, '192.0.2.20')).status).toBe(429);
      const signedIn = await fetch(`${url}/api/v1/session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.20' },
        body: JSON.stringify({ email: owner.email, password: owner.password }),
      });
      expect(signedIn.status).toBe(200);

      for (let i = 0; i < 30; i++) {
        await fetch(`${url}/api/v1/session`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.21' },
          body: JSON.stringify({ email: `p${String(i)}@example.com`, password: 'a guess' }),
        });
      }
      await expect(signInAs(url, owner.email, owner.password)).resolves.not.toBe('');
      expect((await ask(owner.email, '192.0.2.21')).status).toBe(409);
    });
  });
});

/** A mail server that takes connections and never says a word. */
async function startSilentServer(): Promise<{ port: number; stop: () => Promise<void> }> {
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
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

describe('reset links while the mail server never answers', () => {
  let database: TestDatabase;
  let ownerId: string;
  let silent: Awaited<ReturnType<typeof startSilentServer>>;
  let api: INestApplication;
  const logger = new RecordingLogger();

  beforeAll(async () => {
    [database, silent] = await Promise.all([startTestDatabase(), startSilentServer()]);
    api = await startApi(
      testApiEnv(
        database.getConnectionUri(),
        mailEnv({ smtp: { host: '127.0.0.1', port: silent.port } }),
      ),
      {
        logger,
        createApp: swapProviders({
          provide: MAIL_TIMEOUTS,
          useValue: { connectMs: 300, sendMs: 500 } satisfies MailTimeouts,
        }),
      },
    );
    ({ userId: ownerId } = await addOwner(database.getConnectionUri()));
  });

  afterAll(async () => {
    await silent.stop();
    await api.close();
    await database.stop();
  });

  it('still answers 202 within 1 s: the reply never waits for the lookup or the send', async () => {
    const started = Date.now();
    const answer = await askForResetLink(await api.getUrl(), 'ann@example.com');

    expect(answer.status).toBe(202);
    expect(Date.now() - started).toBeLessThan(1000);
    await waitForLogLine(logger, `Reset asked for user ${ownerId}: link made`);
  });

  it('only logs a send that fails after the reply', async () => {
    expect((await askForResetLink(await api.getUrl(), 'ann@example.com')).status).toBe(202);

    expect(await waitForLogLine(logger, `Email reset to user ${ownerId}: failed`)).toMatch(
      new RegExp(`^Email reset to user ${ownerId}: failed \\(timed_out\\)`),
    );
  });

  it('keeps a completed reset when its notice fails to send, only logging the failure', async () => {
    // This api runs on the real clock.
    const token = await makeTestResetLink(database.getConnectionUri(), ownerId, new Date());
    const password = 'a brand new sentence here';

    expect((await completeReset(await api.getUrl(), { token, password })).status).toBe(204);

    expect(
      await waitForLogLine(logger, `Email password-changed to user ${ownerId}: failed`),
    ).toMatch(new RegExp(`^Email password-changed to user ${ownerId}: failed \\(timed_out\\)`));
    await expect(signInAs(await api.getUrl(), 'ann@example.com', password)).resolves.not.toBe('');
  });
});
