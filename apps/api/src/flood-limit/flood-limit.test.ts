import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeToken } from '../access-tokens/token-format.js';
import { loadSettings } from '../settings/settings.js';
import { startApi } from '../start-api.js';
import { addAccessToken, bearer, type TestAccessToken } from '../testing/access-tokens.js';
import { addOtherOrganization } from '../testing/documents.js';
import { addPluginToken } from '../testing/plugin-tokens.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { testApiEnv } from '../testing/test-api-env.js';
import { TestClock } from '../testing/test-clock.js';
import { startTestWorker } from '../testing/test-worker.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

const rateLimited = {
  type: 'about:blank',
  title: 'Too Many Requests',
  status: 429,
  code: 'rate_limited',
  detail: 'Too many requests. Wait a moment and try again.',
};

const seconds = (count: number) => count * 1000;
const start = new Date('2026-05-04T10:00:00.000Z').getTime();

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

interface Answer {
  status: number;
  retryAfter: string | null;
  body: unknown;
}

/** Calls the api at `url` with `method` on `path`, sending `headers` (a cookie, an IP). */
async function call(
  url: string,
  path: string,
  headers: Record<string, string> = {},
  method = 'GET',
  body?: string,
): Promise<Answer> {
  const response = await fetch(`${url}${path}`, { method, headers, body });
  const text = await response.text();
  return {
    status: response.status,
    retryAfter: response.headers.get('retry-after'),
    body: text.startsWith('{') ? JSON.parse(text) : text,
  };
}

/** Whether every answer let the request through (anything but a 429). */
const noneRefused = (answers: Answer[]) => answers.every((answer) => answer.status !== 429);

describe('the flood limit', () => {
  // general 3 a minute; uploads a jar of 10 refilling 1 a minute; search 2 a minute; signed out 4 a minute.
  const env = {
    RATE_LIMIT_PER_MINUTE: '3',
    RATE_LIMIT_UPLOADS_PER_MINUTE: '1',
    RATE_LIMIT_SEARCH_PER_MINUTE: '2',
    RATE_LIMIT_SIGNED_OUT_PER_MINUTE: '4',
  };
  const clock = new TestClock();
  const logger = new RecordingLogger();
  let harness: Harness;
  let hour = 0;

  const advance = (milliseconds: number) => {
    clock.set(new Date(clock.now().getTime() + milliseconds));
  };

  /** `times` calls one after the other, as the signed-in owner unless `headers` say otherwise. */
  async function calls(
    times: number,
    path: string,
    headers: Record<string, string> = { cookie: harness.cookie },
    method = 'GET',
  ): Promise<Answer[]> {
    const answers: Answer[] = [];
    for (let i = 0; i < times; i++) answers.push(await call(harness.url, path, headers, method));
    return answers;
  }

  const read = (headers?: Record<string, string>) =>
    call(harness.url, '/api/v1/me', headers ?? { cookie: harness.cookie });
  const search = () => call(harness.url, '/api/v1/search?q=plan', { cookie: harness.cookie });
  const upload = () => harness.upload([filePart('note.txt', 'hello', 'text/plain')]);
  const signInFrom = (ip: string, headers: Record<string, string> = {}) =>
    call(
      harness.url,
      '/api/v1/session',
      { 'content-type': 'application/json', 'x-forwarded-for': ip, ...headers },
      'POST',
      JSON.stringify({ email: 'nobody@example.com', password: 'a wrong guess' }),
    );

  beforeAll(async () => {
    clock.set(new Date(start));
    harness = await startUploadHarness({ clock, logger, env });
  });

  beforeEach(() => {
    // Every test starts an hour on, when every bucket is full again.
    hour += 1;
    clock.set(new Date(start + hour * 60 * 60 * 1000));
  });

  afterAll(async () => {
    await harness.stop();
  });

  describe('general, per signed-in user', () => {
    it('refuses only the request past the limit, with the wait for the next token', async () => {
      expect(noneRefused(await calls(3, '/api/v1/me'))).toBe(true);

      const refused = await read();

      expect(refused).toEqual({ status: 429, retryAfter: '20', body: rateLimited });
    });

    it('lets one more through as each token comes back', async () => {
      await calls(3, '/api/v1/me');

      advance(seconds(19));
      expect(await read()).toMatchObject({ status: 429, retryAfter: '1' });
      advance(seconds(1));
      expect((await read()).status).toBe(200);
      expect((await read()).status).toBe(429);
      advance(seconds(60));
      expect(noneRefused(await calls(3, '/api/v1/me'))).toBe(true);
      expect((await read()).status).toBe(429);
    });

    it('logs a run of refusals once, naming the user', async () => {
      const before = logger.at('warn').length;
      await calls(5, '/api/v1/me');

      const lines = logger.at('warn').slice(before);

      expect(lines).toEqual([
        `Flood limit: too many requests from user ${harness.owner.userId} (general); refusing the extra ones`,
      ]);
    });
  });

  describe('uploads, per signed-in user', () => {
    it('lets a jar of 10 times the refill through, then refuses with the wait for the next one', async () => {
      const answers = [];
      for (let i = 0; i < 10; i++) answers.push(await upload());
      expect(answers.map((answer) => answer.status)).toEqual(Array<number>(10).fill(201));

      const refused = await upload();

      expect(refused.status).toBe(429);
      expect(refused.body).toEqual(rateLimited);
      expect(refused.headers.get('retry-after')).toBe('60');
      advance(seconds(60));
      expect((await upload()).status).toBe(201);
    });

    it('counts adding a version as an upload, and neither uses up general', async () => {
      const first = await upload();
      const id = String(first.body.id);
      for (let i = 0; i < 8; i++) {
        await harness.addVersion(id, [filePart('note.txt', 'again', 'text/plain')]);
      }
      expect(noneRefused(await calls(3, '/api/v1/me'))).toBe(true);

      expect((await harness.addVersion(id, [filePart('note.txt', 'x', 'text/plain')])).status).toBe(
        201,
      );
      expect((await harness.addVersion(id, [filePart('note.txt', 'y', 'text/plain')])).status).toBe(
        429,
      );
    });
  });

  describe('search, per signed-in user', () => {
    it('refuses the search past the limit, and searches never use up general', async () => {
      expect(noneRefused([await search(), await search()])).toBe(true);

      expect(await search()).toEqual({ status: 429, retryAfter: '30', body: rateLimited });
      expect(noneRefused(await calls(3, '/api/v1/me'))).toBe(true);
      advance(seconds(30));
      expect((await search()).status).toBe(200);
    });
  });

  describe('not signed in, per IP', () => {
    it('counts a locked endpoint called with no session per IP, before its 401', async () => {
      const answers = await calls(4, '/api/v1/me', { 'x-forwarded-for': '203.0.113.7' });
      expect(answers.map((answer) => answer.status)).toEqual([401, 401, 401, 401]);

      expect(await read({ 'x-forwarded-for': '203.0.113.7' })).toEqual({
        status: 429,
        retryAfter: '15',
        body: rateLimited,
      });
      // Another IP has a count of its own.
      expect((await read({ 'x-forwarded-for': '203.0.113.8' })).status).toBe(401);
    });

    it('logs a run of refusals once, never naming the IP', async () => {
      const before = logger.at('warn').length;
      await calls(6, '/api/v1/me', { 'x-forwarded-for': '203.0.113.12' });

      expect(logger.at('warn').slice(before)).toEqual([
        'Flood limit: too many requests from one IP address (not signed in); refusing the extra ones',
      ]);
    });

    it('counts a dead session cookie per IP', async () => {
      const dead = { cookie: 'paperstack_session=not-a-session', 'x-forwarded-for': '203.0.113.9' };
      await calls(4, '/api/v1/me', dead);

      expect((await read(dead)).status).toBe(429);
    });

    it('counts public endpoints per IP even with a live cookie, and never against the user', async () => {
      const withCookie = { cookie: harness.cookie };
      for (let i = 0; i < 4; i++) {
        expect((await signInFrom('203.0.113.10', withCookie)).status).toBe(401);
      }

      expect((await signInFrom('203.0.113.10', withCookie)).body).toEqual(rateLimited);
      expect(noneRefused(await calls(3, '/api/v1/me'))).toBe(true);
    });

    it('never counts signed-in requests against their IP', async () => {
      const fromOffice = { cookie: harness.cookie, 'x-forwarded-for': '203.0.113.11' };
      expect(noneRefused(await calls(3, '/api/v1/me', fromOffice))).toBe(true);

      const signedOut = await calls(4, '/api/v1/me', { 'x-forwarded-for': '203.0.113.11' });

      expect(signedOut.map((answer) => answer.status)).toEqual([401, 401, 401, 401]);
    });

    it.each([
      [
        'addresses in one IPv6 /64',
        ['2001:db8:1:2::1', '2001:db8:1:2::2', '2001:db8:1:2:aaaa::3', '2001:db8:1:2::4'],
        '2001:db8:1:2:ffff::9',
      ],
      [
        'an IPv4-mapped address and its IPv4',
        ['::ffff:198.51.100.5', '198.51.100.5', '::FFFF:198.51.100.5', '198.51.100.5'],
        '::ffff:c633:6405',
      ],
      [
        'addresses that are not valid IPs',
        ['not-an-ip', '999.1.1.1', 'also junk', 'junk!'],
        'more junk',
      ],
    ])('shares one count between %s', async (_, ips, last) => {
      for (const ip of ips) expect((await read({ 'x-forwarded-for': ip })).status).toBe(401);

      expect((await read({ 'x-forwarded-for': last })).status).toBe(429);
      expect((await read({ 'x-forwarded-for': '2001:db8:1:3::1' })).status).toBe(401);
    });
  });

  describe('access tokens, per person apart from the browser', () => {
    let backup: TestAccessToken;
    let scanner: TestAccessToken;

    beforeAll(async () => {
      backup = await addAccessToken(harness.databaseUrl, harness.owner.membershipId);
      scanner = await addAccessToken(harness.databaseUrl, harness.owner.membershipId, {
        name: 'Scanner inbox',
      });
    });

    it("shares one count between a person's tokens, and using it up leaves the browser alone", async () => {
      expect(noneRefused(await calls(2, '/api/v1/me', bearer(backup.token)))).toBe(true);
      expect(noneRefused(await calls(1, '/api/v1/me', bearer(scanner.token)))).toBe(true);

      expect(await read(bearer(scanner.token))).toEqual({
        status: 429,
        retryAfter: '20',
        body: rateLimited,
      });
      expect((await read(bearer(backup.token))).status).toBe(429);
      expect(noneRefused(await calls(3, '/api/v1/me'))).toBe(true);
      expect((await read()).status).toBe(429);
    });

    it("leaves a person's tokens alone when their browser uses up its count", async () => {
      await calls(4, '/api/v1/me');

      expect(noneRefused(await calls(3, '/api/v1/me', bearer(backup.token)))).toBe(true);
    });

    it("counts a token's searches apart from its general calls, shared by all the tokens", async () => {
      const tokenSearch = (token: string) =>
        call(harness.url, '/api/v1/search?q=plan', bearer(token));
      expect(noneRefused([await tokenSearch(backup.token), await tokenSearch(scanner.token)])).toBe(
        true,
      );

      expect((await tokenSearch(backup.token)).status).toBe(429);
      expect((await search()).status).toBe(200);
      expect(noneRefused(await calls(3, '/api/v1/me', bearer(scanner.token)))).toBe(true);
    });

    it('logs a run of refusals once, naming the user and that it is their tokens', async () => {
      const before = logger.at('warn').length;
      await calls(5, '/api/v1/me', bearer(backup.token));

      expect(logger.at('warn').slice(before)).toEqual([
        `Flood limit: too many requests from user ${harness.owner.userId}'s access tokens (general); refusing the extra ones`,
      ]);
    });

    it('counts a wrong token or a broken header per IP, before its 401 or 400', async () => {
      const ip = { 'x-forwarded-for': '203.0.113.14' };
      const answers = [
        await read({ ...ip, ...bearer('pst_wrong') }),
        await read({ ...ip, authorization: 'Bearer' }),
        await read({ ...ip, ...bearer(makeToken()) }),
        await read({ ...ip, authorization: 'Bearer one two' }),
      ];
      expect(answers.map((answer) => answer.status)).toEqual([401, 400, 401, 400]);

      expect(await read({ ...ip, ...bearer('pst_wrong') })).toEqual({
        status: 429,
        retryAfter: '15',
        body: rateLimited,
      });
      // The person behind the IP is not charged for it.
      expect(noneRefused(await calls(3, '/api/v1/me', { ...ip, ...bearer(backup.token) }))).toBe(
        true,
      );
    });
  });

  // Ann installed Robot and Scribe in Acme Docs; Bo Chen runs Robot in Other Co too.
  describe('plugin tokens, per plugin in each organization apart from every person', () => {
    let robot: string;
    let scribe: string;
    let othersRobot: string;
    let annsToken: TestAccessToken;

    let other: { organizationId: string; userId: string };

    beforeAll(async () => {
      other = await addOtherOrganization(harness.databaseUrl);
      annsToken = await addAccessToken(harness.databaseUrl, harness.owner.membershipId, {
        name: 'Nightly export',
      });
    });

    // A plugin token lasts an hour, and every test starts an hour on: so fresh ones each time.
    beforeEach(async () => {
      robot = await addPluginToken(harness, { name: 'robot' });
      scribe = await addPluginToken(harness, { name: 'scribe' });
      othersRobot = await addPluginToken(
        { api: harness.api, databaseUrl: harness.databaseUrl, owner: other },
        { name: 'robot' },
      );
    });

    const list = (token: string) => calls(1, '/api/v1/documents', bearer(token));

    it("gives a plugin its own count in its organization: using it up leaves people, other plugins and the plugin's other organizations alone", async () => {
      expect(noneRefused(await calls(3, '/api/v1/documents', bearer(robot)))).toBe(true);

      expect(await list(robot)).toEqual([{ status: 429, retryAfter: '20', body: rateLimited }]);
      expect(noneRefused(await list(othersRobot))).toBe(true);
      expect(noneRefused(await list(scribe))).toBe(true);
      expect(noneRefused(await calls(3, '/api/v1/me'))).toBe(true);
      expect(noneRefused(await calls(3, '/api/v1/me', bearer(annsToken.token)))).toBe(true);
    });

    it('leaves a plugin alone when the person who installed it uses up their counts', async () => {
      await calls(4, '/api/v1/me');
      await calls(4, '/api/v1/me', bearer(annsToken.token));

      expect(noneRefused(await calls(3, '/api/v1/documents', bearer(robot)))).toBe(true);
    });

    it("counts a plugin's searches apart from its general calls", async () => {
      const pluginSearch = () => call(harness.url, '/api/v1/search?q=plan', bearer(robot));
      expect(noneRefused([await pluginSearch(), await pluginSearch()])).toBe(true);

      expect((await pluginSearch()).status).toBe(429);
      expect((await search()).status).toBe(200);
      expect(noneRefused(await calls(3, '/api/v1/documents', bearer(robot)))).toBe(true);
    });

    it('logs a run of refusals once, naming the plugin and its organization', async () => {
      const before = logger.at('warn').length;
      await calls(5, '/api/v1/documents', bearer(robot));

      expect(logger.at('warn').slice(before)).toEqual([
        `Flood limit: too many requests from plugin robot in organization ${harness.owner.organizationId} (general); refusing the extra ones`,
      ]);
    });
  });

  it('never limits health, ready or GET /api/v1/setup', async () => {
    const ip = { 'x-forwarded-for': '203.0.113.12' };
    const answers = [
      ...(await calls(10, '/api/health', ip)),
      ...(await calls(10, '/api/ready', ip)),
      ...(await calls(10, '/api/v1/setup', ip)),
    ];

    expect(noneRefused(answers)).toBe(true);
    // None of them used up the IP's count.
    expect((await calls(4, '/api/v1/me', ip)).map((answer) => answer.status)).toEqual([
      401, 401, 401, 401,
    ]);
  });

  it('refuses before the brake: a refused sign-in is not a counted brake try', async () => {
    const ip = '203.0.113.13';
    // 4 counted tries, then 40 the flood limit refuses: well past the brake's 30 tries per IP.
    for (let i = 0; i < 4; i++) expect((await signInFrom(ip)).status).toBe(401);
    for (let i = 0; i < 40; i++) expect((await signInFrom(ip)).body).toEqual(rateLimited);
    advance(seconds(60));

    const signIn = await call(
      harness.url,
      '/api/v1/session',
      { 'content-type': 'application/json', 'x-forwarded-for': ip },
      'POST',
      JSON.stringify({ email: harness.owner.email, password: harness.owner.password }),
    );

    expect(signIn.status).toBe(200);
  });
});

// Each burst is over a thousand requests, slow on a busy machine.
describe('a flood limit group set to 0', { timeout: 60_000 }, () => {
  let harness: Harness;
  const off = {
    RATE_LIMIT_PER_MINUTE: '0',
    RATE_LIMIT_UPLOADS_PER_MINUTE: '0',
    RATE_LIMIT_SEARCH_PER_MINUTE: '0',
    RATE_LIMIT_SIGNED_OUT_PER_MINUTE: '0',
  };

  beforeAll(async () => {
    harness = await startUploadHarness({ clock: new TestClock(), env: off });
  });

  afterAll(async () => {
    await harness.stop();
  });

  /** `times` requests at once, in batches, answering each status. */
  async function burst(times: number, send: () => Promise<number>): Promise<number[]> {
    const statuses: number[] = [];
    for (let done = 0; done < times; done += 50) {
      statuses.push(
        ...(await Promise.all(Array.from({ length: Math.min(50, times - done) }, send))),
      );
    }
    return statuses;
  }

  const status = async (path: string, headers: Record<string, string>, method = 'GET') =>
    (await fetch(`${harness.url}${path}`, { method, headers })).status;

  // Each sends one more than the group's default allows, all within one still minute.
  it('turns general off', async () => {
    const statuses = await burst(1001, () => status('/api/v1/me', { cookie: harness.cookie }));
    expect(statuses).not.toContain(429);
  });

  it('turns uploads off', async () => {
    // A malformed upload is refused after it is counted, which keeps this quick.
    const statuses = await burst(1001, () =>
      status('/api/v1/documents', { cookie: harness.cookie }, 'POST'),
    );
    expect(statuses).not.toContain(429);
  });

  it('turns search off', async () => {
    const statuses = await burst(121, () =>
      status('/api/v1/search?q=plan', { cookie: harness.cookie }),
    );
    expect(statuses).not.toContain(429);
  });

  it('turns not signed in off', async () => {
    const statuses = await burst(301, () =>
      status('/api/v1/me', { 'x-forwarded-for': '203.0.113.1' }),
    );
    expect(statuses).not.toContain(429);
  });
});

describe('the flood limit settings', () => {
  it.each([
    'RATE_LIMIT_PER_MINUTE',
    'RATE_LIMIT_UPLOADS_PER_MINUTE',
    'RATE_LIMIT_SEARCH_PER_MINUTE',
    'RATE_LIMIT_SIGNED_OUT_PER_MINUTE',
  ])('stop the api at start when %s is not a whole number, 0 or more', async (name) => {
    for (const value of ['-1', '1.5', 'lots', ' 5']) {
      await expect(
        startApi(testApiEnv('postgres://localhost/paperstack', { [name]: value })),
      ).rejects.toThrow(
        new RegExp(`^Invalid settings:\\n {2}- ${name}: must be a whole number, 0 or more$`),
      );
    }
  });

  it.each([
    ['not set', undefined],
    ['empty', ''],
  ])('take their defaults when %s', (_, value) => {
    const env = testApiEnv('postgres://localhost/paperstack', {
      RATE_LIMIT_PER_MINUTE: value,
      RATE_LIMIT_UPLOADS_PER_MINUTE: value,
      RATE_LIMIT_SEARCH_PER_MINUTE: value,
      RATE_LIMIT_SIGNED_OUT_PER_MINUTE: value,
    });

    expect(loadSettings(env).floodLimits).toEqual({
      general: 1000,
      uploads: 100,
      search: 120,
      signedOut: 300,
    });
  });

  it('are not read by the worker, whose health address is never limited', async () => {
    const harness = await startUploadHarness();
    const worker = await startTestWorker({
      ...harness,
      env: { RATE_LIMIT_PER_MINUTE: 'lots', RATE_LIMIT_SIGNED_OUT_PER_MINUTE: '1' },
    });
    try {
      const statuses = [];
      for (let i = 0; i < 5; i++) statuses.push((await fetch(worker.healthUrl)).status);
      expect(statuses).toEqual([200, 200, 200, 200, 200]);
    } finally {
      await worker.close();
      await harness.stop();
    }
  });
});
