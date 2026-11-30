// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { Plugin } from '@/plugin-list';
import { admin, savedOnInstall, tagger, taggerFrame } from '@/testing/auto-tag-plugin';
import { fakeFrame, hashOf } from '@/testing/fake-frame';
import { fakeScreenWidth } from '@/testing/screen-width';
import { PluginSettingsSection } from './plugin-settings-section';

// The settings section of a plugin that isn't official (ADR 0109, ADR 0105): drawn in a sandboxed
// frame from its plugin's frame page, in the "Not official · sandboxed" card, given no document.
// The frame's bridge runs only the plugin's settings calls, with no document id.

/** The fake api: how each plugin call answers, and the calls sent to it. */
const api = vi.hoisted(() => ({
  answer: (): Promise<Response> => Promise.resolve(Response.json({ answer: null })),
  sent: [] as { path: string; body: unknown }[],
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        api.sent.push({ path: new URL(request.url).pathname, body: await request.json() });
        return api.answer();
      },
    }),
}));

/** The frame page addresses fetched (a restart checks the address first). */
let fetched: string[];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.answer = () => Promise.resolve(Response.json({ answer: null }));
  api.sent = [];
  fetched = [];
  fakeScreenWidth(false);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  vi.stubGlobal('fetch', (address: string) => {
    fetched.push(address);
    return Promise.resolve(new Response('', { status: 200 }));
  });
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
  document.documentElement.classList.remove('dark');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Tagger's settings section as `plugin`, drawn for the Admin; `redraw` passes a new `draws`. */
function show(plugin: Plugin = tagger()) {
  const drawn = render(<PluginSettingsSection plugin={plugin} person={admin} draws={0} />);
  return {
    redraw: (draws: number) => {
      drawn.rerender(<PluginSettingsSection plugin={plugin} person={admin} draws={draws} />);
    },
  };
}

const section = () => screen.getByRole('region', { name: 'Auto-tag rules' });
const theFrame = () => within(section()).getByTitle<HTMLIFrameElement>('Auto-tag rules');
const greyLine = 'Tagger’s own settings show here once it’s on and running';

/** Tagger's frame, ready, its port handed over. */
function readyFrame() {
  const frame = fakeFrame(theFrame());
  frame.ready();
  return frame;
}

/** Sends `height` as a resize, then lets one frame be drawn; the frame's height after. */
async function resized(frame: ReturnType<typeof fakeFrame>, height: number) {
  await frame.send({ type: 'resize', height });
  act(() => {
    vi.advanceTimersToNextFrame();
  });
  return theFrame().style.height;
}

describe('a sandboxed settings section', () => {
  it('shows in the “Not official · sandboxed” card, in a sandboxed frame naming its settings section', () => {
    show();

    expect(within(section()).getByText('Not official · sandboxed')).toBeDefined();
    expect(within(section()).queryByText('Official plugin')).toBeNull();
    const frame = theFrame();
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(frame.getAttribute('src')?.split('#')[0]).toBe(taggerFrame);
    expect(hashOf(frame).get('section')).toBe('rules');
    expect(hashOf(frame).get('code')).toMatch(/^[0-9a-f]{32}$/u);
  });

  it('sends the frame the theme and its props: person, plugin and actions, never a document', async () => {
    show();

    expect(await readyFrame().messages(2)).toEqual([
      { type: 'theme', theme: 'light' },
      {
        type: 'props',
        props: {
          person: { id: 'u7', name: 'Omar Ali', role: 'admin', language: 'de-DE' },
          plugin: { name: 'tagger', version: '1.2.0' },
          can: ['documents.view', 'plugins.manage'],
        },
      },
    ]);
  });

  it('runs a settings call over the bridge with no document id', async () => {
    api.answer = () => Promise.resolve(Response.json({ answer: { message: 'Cleared 3 records' } }));
    show();

    const outcome = await readyFrame().ask({
      type: 'call',
      id: 1,
      name: 'clear-history',
      input: {},
      documentId: 'd1',
    });

    expect(outcome).toEqual({ ok: true, answer: { message: 'Cleared 3 records' } });
    expect(api.sent).toEqual([
      { path: '/api/v1/plugin-calls/tagger/clear-history', body: { input: {} } },
    ]);
  });

  it('refuses a document call over the bridge without asking the api', async () => {
    show();

    const outcome = await readyFrame().ask({ type: 'call', id: 1, name: 'retag', input: {} });

    expect(outcome).toEqual({
      ok: false,
      code: 'not_allowed',
      message: 'Only Tagger’s settings calls run here.',
    });
    expect(api.sent).toEqual([]);
  });

  it('is drawn again in a fresh frame after each save of the form, and on its own refresh()', async () => {
    const shown = show();
    const first = hashOf(theFrame()).get('code');

    shown.redraw(1);
    const second = hashOf(theFrame()).get('code');
    expect(second).not.toBe(first);

    await readyFrame().send({ type: 'refresh' });
    expect(hashOf(theFrame()).get('code')).not.toBe(second);
  });

  it('stays between 40 and 640 px tall', async () => {
    show();
    const frame = readyFrame();

    expect(await resized(frame, 12)).toBe('40px');
    expect(await resized(frame, 2_000)).toBe('640px');
  });

  it('keeps the frame’s trouble inside its box: a frame that crashes twice shows the stopped-working card there', async () => {
    show();
    await readyFrame().send({ type: 'crashed', message: 'No rules' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    await readyFrame().send({ type: 'crashed', message: 'No rules again' });

    expect(within(section()).getByText('Tagger stopped working.')).toBeDefined();
    expect(within(section()).getByText('Not official · sandboxed')).toBeDefined();
    expect(fetched).toEqual([taggerFrame]);
  });

  it('shows the grey line in its place once a call finds the plugin turned off', async () => {
    api.answer = () =>
      Promise.resolve(
        Response.json(
          { code: 'plugin_off', detail: 'Tagger is off right now.' },
          { status: 409, headers: { 'content-type': 'application/problem+json' } },
        ),
      );
    show();

    await readyFrame().ask({ type: 'call', id: 1, name: 'rules', input: {} });

    expect(await screen.findByText(greyLine)).toBeDefined();
    expect(screen.queryByRole('region', { name: 'Auto-tag rules' })).toBeNull();
  });

  it.each<[string, Partial<Plugin>]>([
    [
      'is off',
      { state: 'installed', runs: false, installed: { ...savedOnInstall(), enabled: false } },
    ],
    [
      'needs settings',
      {
        runs: false,
        installed: { ...savedOnInstall(), missingSettings: [{ key: 'pdfTag', label: 'PDF tag' }] },
      },
    ],
  ])('shows the grey line in its place, with no frame, while the plugin %s', (_, fields) => {
    show(tagger(fields));

    expect(screen.getByText(greyLine)).toBeDefined();
    expect(screen.queryByRole('region', { name: 'Auto-tag rules' })).toBeNull();
    expect(screen.queryByTitle('Auto-tag rules')).toBeNull();
  });
});
