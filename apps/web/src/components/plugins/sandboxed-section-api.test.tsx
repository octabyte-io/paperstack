// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenFetch } from '@/testing/screen-fetch';
import { fakeScreenWidth } from '@/testing/screen-width';
import { fakeFrame, showSection } from '@/testing/word-count-section';

// A sandboxed section's `api` requests (ADR 0106, ADR 0091), driven against a fake frame: our page
// sends each to its own `/api/v1` only, as the person looking through the plugin, under the same
// limits as the frame's calls.

// The frame's plugin calls never answer, so they keep their waiting places.
vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: () => new Promise<Response>(() => undefined),
    }),
}));

beforeEach(() => {
  fakeScreenWidth(false);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the frame’s api requests', () => {
  /** Word count's frame, shown and ready, with the browser's `fetch` stood in for. */
  function apiFrame() {
    const browser = fakeScreenFetch();
    showSection();
    const frame = fakeFrame();
    frame.ready();
    return { frame, browser };
  }

  it('sends one through our page as the person looking, with the plugin header, and answers the whole response', async () => {
    const { frame, browser } = apiFrame();
    browser.answer = () =>
      Promise.resolve(Response.json({ id: 'd1' }, { status: 200, headers: { 'x-extra': 'yes' } }));

    const outcome = await frame.ask({
      type: 'api',
      id: 1,
      method: 'GET',
      path: '/api/v1/documents/d1/text',
      headers: [['accept', 'application/json']],
      body: null,
    });

    expect(browser.sent).toEqual([
      {
        method: 'GET',
        url: `${location.origin}/api/v1/documents/d1/text`,
        headers: { accept: 'application/json', 'paperstack-plugin': 'word-count' },
        credentials: 'same-origin',
        body: '',
      },
    ]);
    expect(outcome).toMatchObject({ ok: true, status: 200 });
    const { headers, body } = outcome as { headers: [string, string][]; body: ArrayBuffer };
    expect(Object.fromEntries(headers)).toMatchObject({ 'x-extra': 'yes' });
    expect(JSON.parse(new TextDecoder().decode(body))).toEqual({ id: 'd1' });
  });

  it.each([
    ['a full address', 'https://evil.test/api/v1/documents'],
    ['our own host in full', `${location.origin}/api/v1/documents`],
    ['another host', '//evil.test/api/v1/documents'],
    ['a path outside the api', '/settings'],
    ['a path outside /api/v1', '/api/internal/sessions'],
    ['a path that climbs out of /api/v1', '/api/v1/../internal/sessions'],
    ['a path with backslashes', '/api/v1/..\\..\\settings'],
  ])('refuses %s without sending any request', async (_, path) => {
    const { frame, browser } = apiFrame();

    expect(await frame.ask({ type: 'api', id: 1, method: 'GET', path })).toMatchObject({
      ok: false,
      code: 'not_an_api_address',
    });
    expect(browser.sent).toEqual([]);
  });

  it('sends the body and what it is, but never a token or any other header of the frame', async () => {
    const { frame, browser } = apiFrame();
    const body = new TextEncoder().encode('{"name":"PDF"}').buffer;

    await frame.ask({
      type: 'api',
      id: 1,
      method: 'POST',
      path: '/api/v1/tags',
      headers: [
        ['content-type', 'application/json'],
        ['authorization', 'Bearer stolen'],
        ['paperstack-plugin', 'auto-tag'],
        ['x-other', 'yes'],
      ],
      body,
    });

    expect(browser.sent).toMatchObject([
      {
        method: 'POST',
        url: `${location.origin}/api/v1/tags`,
        headers: { 'content-type': 'application/json', 'paperstack-plugin': 'word-count' },
        body: '{"name":"PDF"}',
      },
    ]);
    expect(Object.keys(browser.sent[0]?.headers ?? {})).toEqual([
      'content-type',
      'paperstack-plugin',
    ]);
  });

  it('answers the api’s own refusal, turned off included, as the api gave it', async () => {
    const { frame, browser } = apiFrame();
    browser.answer = () =>
      Promise.resolve(
        Response.json(
          { code: 'plugin_not_enabled', detail: 'Word count is turned off.' },
          { status: 403 },
        ),
      );

    const outcome = await frame.ask({ type: 'api', id: 1, method: 'GET', path: '/api/v1/tags' });

    expect(outcome).toMatchObject({ ok: true, status: 403 });
    const { body } = outcome as { body: ArrayBuffer };
    expect(JSON.parse(new TextDecoder().decode(body))).toMatchObject({
      code: 'plugin_not_enabled',
    });
  });

  it('answers a request that got no answer at all as unreachable', async () => {
    const { frame, browser } = apiFrame();
    browser.answer = () => Promise.reject(new TypeError('offline'));

    expect(
      await frame.ask({ type: 'api', id: 1, method: 'GET', path: '/api/v1/tags' }),
    ).toMatchObject({ ok: false, code: 'unreachable' });
  });

  it('refuses a request whose body is over 64 KB as too large, before sending it', async () => {
    const { frame, browser } = apiFrame();

    expect(
      await frame.ask({
        type: 'api',
        id: 1,
        method: 'POST',
        path: '/api/v1/tags',
        body: new ArrayBuffer(64 * 1024),
      }),
    ).toMatchObject({ ok: false, code: 'request_too_large' });
    expect(browser.sent).toEqual([]);
  });

  it('shares the 20 waiting places and the 30 seconds with calls', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { frame, browser } = apiFrame();
    browser.answer = () => new Promise(() => undefined);

    for (let id = 1; id <= 19; id += 1)
      await frame.send({ type: 'call', id, name: 'count', input: null });
    await frame.send({ type: 'api', id: 20, method: 'GET', path: '/api/v1/tags' });
    expect(
      await frame.ask({ type: 'api', id: 21, method: 'GET', path: '/api/v1/tags' }),
    ).toMatchObject({ ok: false, code: 'too_busy' });
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    // The theme, the props, the 21st's answer, then all 20 timed out.
    const answers = await frame.messages(2 + 1 + 20);
    expect(answers.find((each) => (each as { id?: number }).id === 20)).toMatchObject({
      outcome: { ok: false, code: 'timed_out' },
    });
  });
});
