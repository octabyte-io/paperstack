import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SetupService } from '../setup/setup.service.js';
import { startApi } from '../start-api.js';
import { startTestDatabase, type TestDatabase } from '../testing/postgres.js';
import { swapProviders } from '../testing/swap-providers.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { addAccessToken, bearer } from '../testing/access-tokens.js';
import { addOwner, signIn } from '../testing/users.js';
import { AppLogger } from './app-logger.js';

type Line = Record<string, unknown>;

/** Every line the apis below write, as JSON, at `debug` so the quiet lines show too. */
const lines: Line[] = [];
const logger = new AppLogger({
  app: 'api',
  level: 'debug',
  json: true,
  write: (line) => lines.push(JSON.parse(line) as Line),
});

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const goodId = 'c0ffee00-1234-4abc-8def-0123456789ab';

/** A request's lines and answer: everything logged from its start until its own ending line. */
async function call(api: INestApplication, path: string, init: RequestInit = {}) {
  lines.length = 0;
  const response = await fetch(`${await api.getUrl()}${path}`, init);
  const body: unknown = await response.json();
  // The ending line is written once the answer is sent, so it may come just after it arrives.
  await vi.waitFor(() => {
    expect(lines.some((line) => line.message === 'Request ended')).toBe(true);
  });
  return { response, body, lines: [...lines] };
}

describe('the request id', () => {
  let database: TestDatabase;
  let api: INestApplication;

  /** A setup with the wrong code: a JSON body read, and a warning logged mid-request. */
  const wrongSetupCode = (headers: Record<string, string> = {}) =>
    call(api, '/api/v1/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({
        organizationName: 'Acme Docs',
        ownerName: 'Ann Lee',
        email: 'ann@example.com',
        password: 'correct horse battery staple',
        setupCode: 'ABCD-EFGH',
      }),
    });

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()), { logger });
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('uses a good incoming id, returns it in the header, and every line of the request carries it', async () => {
    const { response, lines } = await wrongSetupCode({ 'x-request-id': goodId });

    expect(response.status).toBe(403);
    expect(response.headers.get('x-request-id')).toBe(goodId);
    expect(lines.map((line) => line.message)).toEqual([
      expect.stringMatching(/^Wrong setup code/),
      'Request ended',
    ]);
    for (const line of lines) expect(line.requestId).toBe(goodId);
  });

  it.each([
    ['missing', undefined],
    ['not our format', 'my-own-id'],
    ['in capitals', goodId.toUpperCase()],
    ['too long', `${goodId}0`],
    ['very long', `${goodId}${'a'.repeat(8000)}`],
  ])('replaces one that is %s with a new one, used on every line', async (_, sent) => {
    const { response, lines } = await wrongSetupCode(
      sent === undefined ? {} : { 'x-request-id': sent },
    );

    const id = response.headers.get('x-request-id');
    expect(id).toMatch(uuid);
    expect(id).not.toBe(sent);
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line.requestId).toBe(id);
  });

  it('is new for each request', async () => {
    const first = await call(api, '/api/v1/setup');
    const second = await call(api, '/api/v1/setup');

    expect(first.response.headers.get('x-request-id')).not.toBe(
      second.response.headers.get('x-request-id'),
    );
  });
});

describe("a request's ending line", () => {
  let database: TestDatabase;
  let api: INestApplication;
  let owner: ReturnType<typeof addOwner> | undefined;

  /** The install's owner, put in by the first test that needs them. */
  const theOwner = () => (owner ??= addOwner(database.getConnectionUri()));

  beforeAll(async () => {
    database = await startTestDatabase();
    api = await startApi(testApiEnv(database.getConnectionUri()), { logger });
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  beforeEach(() => {
    lines.length = 0;
  });

  it('is one info line with the method, the path without its query, the status and the duration', async () => {
    const { response, lines } = await call(api, '/api/v1/setup?marker=ann%40example.com');

    expect(lines).toEqual([
      {
        level: 'info',
        pid: process.pid,
        timestamp: expect.any(Number) as number,
        message: 'Request ended',
        context: 'Request',
        app: 'api',
        requestId: response.headers.get('x-request-id'),
        method: 'GET',
        path: '/api/v1/setup',
        status: 200,
        durationMs: expect.any(Number) as number,
      },
    ]);
    expect(JSON.stringify(lines)).not.toMatch(/marker|example/);
  });

  it('names the signed-in person by user id', async () => {
    const owner = await theOwner();
    const cookie = await signIn(await api.getUrl(), owner);

    const { lines } = await call(api, '/api/v1/me', { headers: { cookie } });

    expect(lines).toEqual([
      expect.objectContaining({
        message: 'Request ended',
        path: '/api/v1/me',
        status: 200,
        userId: owner.userId,
      }),
    ]);
    expect(JSON.stringify(lines)).not.toContain(owner.email);
  });

  it('names an access token’s call by the token’s id', async () => {
    const owner = await theOwner();
    const token = await addAccessToken(database.getConnectionUri(), owner.membershipId);

    const { lines } = await call(api, '/api/v1/me', { headers: bearer(token.token) });

    expect(lines).toEqual([
      expect.objectContaining({ message: 'Request ended', status: 200, tokenId: token.id }),
    ]);
    expect(lines[0]).not.toHaveProperty('userId');
  });

  it.each(['/api/health', '/api/ready'])('is at debug only for %s', async (path) => {
    const { lines } = await call(api, path);

    expect(lines).toEqual([
      expect.objectContaining({ level: 'debug', message: 'Request ended', path, status: 200 }),
    ]);
  });
});

describe('an unexpected error', () => {
  let database: TestDatabase;
  let api: INestApplication;

  beforeAll(async () => {
    database = await startTestDatabase();
    const failing = { isDone: () => Promise.reject(new Error('The database fell over')) };
    api = await startApi(testApiEnv(database.getConnectionUri()), {
      logger,
      createApp: swapProviders({ provide: SetupService, useValue: failing }),
    });
  });

  afterAll(async () => {
    await api.close();
    await database.stop();
  });

  it('answers 500 with the request id, which its error line and ending line carry', async () => {
    const { response, body, lines } = await call(api, '/api/v1/setup', {
      headers: { 'x-request-id': goodId },
    });

    expect(response.status).toBe(500);
    expect(body).toMatchObject({ code: 'internal_error', requestId: goodId });
    expect(lines).toEqual([
      expect.objectContaining({ level: 'error', context: 'Problem', requestId: goodId }),
      expect.objectContaining({ message: 'Request ended', status: 500, requestId: goodId }),
    ]);
  });
});
