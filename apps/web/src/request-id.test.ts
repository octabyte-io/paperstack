import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeApi } from './testing/fake-api';
import { type RunningWeb, startWeb } from './testing/start-web';

/** Our request id's shape: a lowercase UUID, the only one the api takes as sent. */
const ourId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface PageLine {
  level: string;
  message: string;
  app: string;
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
}

describe('the request id web gives each request', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.beHealthy('1.0.0');
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  /** Web's request lines so far: JSON, one per served page. */
  const pageLines = () =>
    web
      .output()
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as PageLine)
      .filter(({ message }) => message === 'Request ended');

  /** The one line of the page at `path`, once its answer has ended. */
  const lineOf = (path: string) =>
    vi.waitFor(() => {
      const lines = pageLines().filter((line) => line.path === path);
      expect(lines).toHaveLength(1);
      return lines[0] as PageLine;
    });

  /** The request ids the api received from now on, by path. */
  function receivedFromNow() {
    const before = api.received.length;
    return () =>
      api.received
        .slice(before)
        .map(({ url, headers }) => ({ path: url.split('?')[0], id: headers['x-request-id'] }));
  }

  it.each([
    ['one of ours', '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed'],
    ['malformed', 'planted id'],
    ['overlong', `1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed${'0'.repeat(2000)}`],
  ])(
    "never hands the api a visitor's X-Request-Id (%s) as-is on the /api forwarding",
    async (_case, sent) => {
      const received = receivedFromNow();

      await fetch(`${web.url}/api/health`, { headers: { 'x-request-id': sent } });

      const [call] = received();
      expect(call?.id).toMatch(ourId);
      expect(call?.id).not.toBe(sent);
    },
  );

  it("goes with web's own calls to the api for a page, and on the page's one line", async () => {
    api.answerMe(undefined);
    const received = receivedFromNow();

    await fetch(`${web.url}/documents?q=lease`, {
      headers: { 'x-request-id': '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed' },
      redirect: 'manual',
    });

    const line = await lineOf('/documents');
    expect(line).toEqual({
      level: 'info',
      pid: expect.any(Number) as unknown,
      timestamp: expect.any(Number) as unknown,
      message: 'Request ended',
      context: 'Request',
      requestId: expect.stringMatching(ourId) as unknown,
      method: 'GET',
      path: '/documents',
      status: 307,
      durationMs: expect.any(Number) as unknown,
      app: 'web',
    });
    expect(received()).toContainEqual({ path: '/api/v1/me', id: line.requestId });
    expect(new Set(received().map(({ id }) => id))).toEqual(new Set([line.requestId]));
  });

  it("goes with the status page's checks of the api", async () => {
    // startWeb's own checks that web is up opened /status before.
    const statusLines = () => pageLines().filter(({ path }) => path === '/status');
    const earlier = statusLines().length;
    const received = receivedFromNow();

    await fetch(`${web.url}/status`);

    const line = await vi.waitFor(() => {
      expect(statusLines()).toHaveLength(earlier + 1);
      return statusLines()[earlier] as PageLine;
    });
    expect(line.status).toBe(200);
    expect(received()).toEqual(
      expect.arrayContaining([
        { path: '/api/health', id: line.requestId },
        { path: '/api/ready', id: line.requestId },
      ]),
    );
  });

  it('writes no line for /api, Next.js files or images', async () => {
    for (const path of ['/api/health', '/_next/static/none.js', '/favicon.ico', '/logo.png'])
      await fetch(`${web.url}${path}`);
    // A page after them, so their lines would be written by the time its line is.
    await fetch(`${web.url}/sign-in`, { redirect: 'manual' });
    await lineOf('/sign-in');

    const paths = pageLines().map(({ path }) => path);
    expect(paths.filter((path) => /^\/(api|_next)\/|\.(ico|png)$/.test(path))).toEqual([]);
  });
});

describe('web at LOG_LEVEL warn', () => {
  let api: FakeApi;
  let web: RunningWeb;

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    web = await startWeb({ API_INTERNAL_URL: api.url, LOG_LEVEL: 'warn' });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('writes no line for a page served well, still handing the api its id', async () => {
    await fetch(`${web.url}/sign-in`, { redirect: 'manual' });

    await vi.waitFor(() => {
      expect(api.received.at(-1)?.headers['x-request-id']).toMatch(ourId);
    });
    expect(web.output()).not.toContain('Request ended');
  });
});
