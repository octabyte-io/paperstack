import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportServerError, sayWhereReportsGo } from './error-reports';
import { readSettings } from './settings';
import type { LogFields } from './web-log';

// Web's error reports (ADR 0127): a server error Next.js hands `onRequestError` is posted to the
// tracker as the same allow-listed report as the api's, with web's request id; with no
// `SENTRY_DSN` nothing is sent.

const to = {
  host: 'tracker.example:9000',
  url: 'http://tracker.example:9000/api/1/envelope/',
  publicKey: 'fake-public-key',
  environment: 'staging',
};

const markers = {
  cookie: 'paperstack_session=cookie-marker-9052',
  header: 'header-marker-4410',
  email: 'quill.marker@example.org',
};

const requestId = '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed';

/** A request as Next.js tells it, carrying web's request id and markers in its headers. */
const request = {
  method: 'GET',
  path: '/documents?q=query-marker-3817',
  headers: { 'x-request-id': requestId, cookie: markers.cookie, 'x-marker': markers.header },
};

/** What the stubbed `fetch` was sent, one entry per call. */
let sent: { url: string; init: RequestInit & { body: string } }[] = [];

beforeEach(() => {
  sent = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit & { body: string }) => {
    sent.push({ url, init });
    return Promise.resolve(new Response(null, { status: 200 }));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The event of the envelope sent: its last line. */
const eventSent = () =>
  JSON.parse(sent[0]?.init.body.split('\n').at(-1) ?? '') as Record<string, unknown>;

/** A web log keeping its lines. */
function keptLog() {
  const lines: { level: string; context: string; message: string; fields: LogFields }[] = [];
  const log = (level: string, context: string, message: string, fields: LogFields) =>
    lines.push({ level, context, message, fields });
  return { lines, log };
}

describe('a server error of web', () => {
  it('is sent as an allow-listed report with web’s request id, route pattern, method and status', async () => {
    await reportServerError(
      to,
      new TypeError(`Cannot read properties of undefined (reading ${markers.email})`),
      request,
      { routePath: '/documents/[id]' },
      keptLog().log,
    );

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(to.url);
    expect(new Headers(sent[0]?.init.headers).get('x-sentry-auth')).toMatch(
      /sentry_key=fake-public-key/,
    );
    const event = eventSent();
    expect(Object.keys(event).sort()).toEqual(
      [
        'event_id',
        'timestamp',
        'platform',
        'level',
        'release',
        'environment',
        'tags',
        'exception',
      ].sort(),
    );
    expect(event).toMatchObject({
      level: 'error',
      platform: 'node',
      tags: {
        app: 'web',
        request_id: requestId,
        method: 'GET',
        route: '/documents/[id]',
        status: '500',
      },
      exception: {
        values: [
          { type: 'TypeError', value: 'Cannot read properties of undefined (reading [removed])' },
        ],
      },
    });
    // The environment is the setting's, as for the api and the worker: `NODE_ENV`, else production.
    expect(event.environment).toBe('staging');
    const text = JSON.stringify(event);
    for (const marker of [...Object.values(markers), 'query-marker-3817']) {
      expect(text).not.toContain(marker);
    }
  });

  it('sends nothing, with no network call, while SENTRY_DSN is unset', async () => {
    await reportServerError(
      undefined,
      new Error('Broken'),
      request,
      { routePath: '/' },
      keptLog().log,
    );

    expect(sent).toEqual([]);
  });

  it('writes one warning naming only the tracker’s host when the report can’t be sent', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('connect ECONNREFUSED')));
    const { lines, log } = keptLog();

    await reportServerError(to, new Error('Broken'), request, { routePath: '/' }, log);

    expect(lines).toEqual([
      {
        level: 'warn',
        context: 'ErrorReports',
        message: 'Error report could not be sent to tracker.example:9000',
        fields: {},
      },
    ]);
  });
});

describe('web’s start-up line on error reports', () => {
  it.each([
    [to, 'Error reports on: sending to tracker.example:9000'],
    [undefined, 'Error reports off: SENTRY_DSN is not set'],
  ])('says where reports go', (where, message) => {
    const { lines, log } = keptLog();

    sayWhereReportsGo(where, log);

    expect(lines).toEqual([{ level: 'info', context: 'ErrorReports', message, fields: {} }]);
  });
});

describe('the environment reports name', () => {
  it.each([
    ['staging', 'staging'],
    ['', 'production'],
  ])('is NODE_ENV (%j) or production when unset, as the api’s', (nodeEnv, environment) => {
    const read = readSettings({
      NODE_ENV: nodeEnv as 'production',
      API_INTERNAL_URL: 'http://api:3001',
      SENTRY_DSN: 'http://fake-public-key@tracker.example:9000/1',
    });

    expect(read.ok && read.settings.SENTRY_DSN).toMatchObject({
      host: 'tracker.example:9000',
      environment,
    });
  });
});
