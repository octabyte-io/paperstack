// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import { hashOf } from '@/testing/fake-frame';
import { fakeScreenWidth } from '@/testing/screen-width';
import {
  fakeFrame,
  frameAddress,
  invoice,
  omar,
  showSection,
  theFrame,
} from '@/testing/word-count-section';

// Our page's half of the message bridge (ADR 0106), driven against a fake frame: the test plays
// the frame page, sending "ready" as its window and talking over the port our page hands it.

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

/** How many times the section asked to read the document page again. */
let refreshes = 0;

beforeEach(() => {
  api.answer = () => Promise.resolve(Response.json({ answer: null }));
  api.sent = [];
  refreshes = 0;
  fakeScreenWidth(false);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
  document.documentElement.classList.remove('dark');
});

afterEach(() => {
  cleanup();
  // A toast draws on the page by itself until it closes: none outlasts its test.
  document.body.replaceChildren();
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a sandboxed section’s frame', () => {
  it('runs with scripts and forms only, allows nothing, and names its section and a one-time code after #', () => {
    showSection();

    const frame = theFrame();
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(frame.getAttribute('allow')).toBe('');
    expect(frame.getAttribute('src')?.split('#')[0]).toBe(frameAddress);
    const hash = hashOf(frame);
    expect(hash.get('section')).toBe('count');
    expect(hash.get('code')).toMatch(/^[0-9a-f]{32}$/u);
    cleanup();
    showSection();
    expect(hashOf(theFrame()).get('code')).not.toBe(hash.get('code'));
  });
});

describe('the bridge’s handshake', () => {
  it('hands a private port to “ready” with the right code from its own frame, then sends the theme and props over it', async () => {
    showSection();
    const frame = fakeFrame();

    const port = frame.ready();
    expect(port).toBeDefined();
    expect(await frame.messages(2)).toEqual([
      { type: 'theme', theme: 'light' },
      {
        type: 'props',
        props: {
          document: {
            id: 'd1',
            title: 'Invoice',
            extension: 'pdf',
            folderId: null,
            tagIds: [],
          },
          person: { id: 'u7', name: 'Omar Ali', role: 'viewer', language: 'de-DE' },
          plugin: { name: 'word-count', version: '1.2.0' },
          can: ['documents.view', 'documents.download'],
        },
      },
    ]);
  });

  it('never hands a plugin PaperStack’s own system.view among what the person can do', async () => {
    showSection(invoice, {
      ...omar,
      role: 'admin',
      can: ['documents.view', 'plugins.manage', 'system.view'],
    });
    const frame = fakeFrame();

    frame.ready();
    const [, props] = await frame.messages(2);
    expect(props).toMatchObject({ props: { can: ['documents.view', 'plugins.manage'] } });
  });

  it('ignores “ready” with a wrong code', () => {
    showSection();
    const frame = fakeFrame();

    frame.ready('0'.repeat(32));
    expect(frame.handed).toEqual([]);
  });

  it('ignores “ready” from any other window, even with the right code', () => {
    showSection();
    const frame = fakeFrame();
    const code = hashOf(theFrame()).get('code');

    frame.post({ type: 'ready', code, bridgeVersion: 1 }, window);
    expect(frame.handed).toEqual([]);
  });

  it('hands the port over once only', () => {
    showSection();
    const frame = fakeFrame();

    frame.ready();
    frame.ready();
    expect(frame.handed).toHaveLength(1);
  });
});

describe('what the bridge drops', () => {
  it('drops a badly shaped message from its frame and logs it under the plugin’s name', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    showSection();
    const frame = fakeFrame();

    frame.post({ type: 'ready', code: 42 });
    expect(frame.handed).toEqual([]);
    frame.ready();
    await frame.send({ type: 'resize', height: 'tall' });
    await frame.send({ type: 'open', url: 'https://example.test' });

    const lines = logged.mock.calls.map((args) => String(args[0]));
    expect(lines).toHaveLength(3);
    expect(lines.every((line) => line.includes('word-count'))).toBe(true);
    expect(screen.getByLabelText('Loading')).toBeDefined();
  });

  it('says “Couldn’t load” to a frame of a bridge version it doesn’t know', () => {
    showSection();
    const frame = fakeFrame();

    frame.ready(undefined, 2);
    expect(frame.handed).toEqual([]);
    expect(screen.getByText('Couldn’t load')).toBeDefined();
    expect(screen.queryByTitle('Word count')).toBeNull();
  });
});

describe('the props and theme', () => {
  it('sends the props again when the document is read again or another one opens, never otherwise', async () => {
    const shown = showSection();
    const frame = fakeFrame();
    frame.ready();
    await frame.messages(2);

    shown.redraw({ ...invoice, tags: [{ id: 't1', name: 'Paid', color: 'green' as const }] });
    shown.redraw({ ...invoice, id: 'd2', title: 'Receipt', fileName: 'Receipt.png' });
    const received = await frame.messages(4);
    expect(received.slice(2)).toMatchObject([
      { type: 'props', props: { document: { id: 'd1', tagIds: ['t1'] } } },
      { type: 'props', props: { document: { id: 'd2', title: 'Receipt', extension: 'png' } } },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(received).toHaveLength(4);
  });

  it('sends the theme as light or dark at the start and whenever it changes', async () => {
    document.documentElement.classList.add('dark');
    showSection();
    const frame = fakeFrame();
    frame.ready();
    expect((await frame.messages(2))[0]).toEqual({ type: 'theme', theme: 'dark' });

    act(() => {
      document.documentElement.classList.remove('dark');
    });
    expect((await frame.messages(3))[2]).toEqual({ type: 'theme', theme: 'light' });
  });
});

describe('the frame’s look and size', () => {
  /** Word count's frame, ready, on a page whose timers and frames the test moves on. */
  function readyFrame() {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    showSection();
    const frame = fakeFrame();
    frame.ready();
    return frame;
  }

  /** Sends `heights` as resizes, then lets one frame be drawn; the frame's height after. */
  async function resized(frame: ReturnType<typeof fakeFrame>, ...heights: number[]) {
    for (const height of heights) await frame.send({ type: 'resize', height });
    act(() => {
      vi.advanceTimersToNextFrame();
    });
    return theFrame().style.height;
  }

  it('stays hidden behind the skeleton until its first draw, then fills the section’s width', async () => {
    const frame = readyFrame();

    expect(screen.getByLabelText('Loading')).toBeDefined();
    expect(theFrame().className).toContain('opacity-0');
    expect(await resized(frame, 120)).toBe('120px');

    expect(screen.queryByLabelText('Loading')).toBeNull();
    expect(theFrame().className).not.toContain('opacity-0');
    expect(theFrame().className).toContain('w-full');
  });

  it('counts only the latest resize, once per frame drawn', async () => {
    const frame = readyFrame();

    expect(await resized(frame, 120, 300, 210)).toBe('210px');
  });

  it('stays between 40 and 640 px tall on a desktop', async () => {
    const frame = readyFrame();

    expect(await resized(frame, 12)).toBe('40px');
    expect(await resized(frame, 2_000)).toBe('640px');
    expect(await resized(frame, 639.4)).toBe('640px');
  });

  it('on a phone stays within 60% of the panel’s visible height, never below 160 px, worked out again on resize', async () => {
    fakeScreenWidth(true);
    let panelHeight = 800;
    const frame = readyFrame();
    const panel = theFrame().closest('[data-panel-body]') ?? document.documentElement;
    vi.spyOn(panel, 'clientHeight', 'get').mockImplementation(() => panelHeight);

    expect(await resized(frame, 2_000)).toBe('480px');
    expect(await resized(frame, 300)).toBe('300px');
    panelHeight = 200;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(await resized(frame)).toBe('160px');
    panelHeight = 2_000;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(await resized(frame, 2_000)).toBe('640px');
  });
});

describe('what the frame asks of our page', () => {
  /** Word count's frame, shown and ready. */
  function askingFrame() {
    showSection(invoice, omar, () => {
      refreshes += 1;
    });
    const frame = fakeFrame();
    frame.ready();
    return frame;
  }

  /** Word count's frame, shown, ready and drawn, so it is loading no longer (fake timers). */
  async function drawnAskingFrame() {
    const frame = askingFrame();
    await frame.send({ type: 'resize', height: 120 });
    act(() => {
      vi.advanceTimersToNextFrame();
    });
    return frame;
  }

  it('runs a call of its own plugin on the open document, whatever plugin or document it names', async () => {
    api.answer = () => Promise.resolve(Response.json({ answer: { words: 12 } }));
    const frame = askingFrame();

    const outcome = await frame.ask({
      type: 'call',
      id: 1,
      name: 'count',
      input: { words: true },
      plugin: 'auto-tag',
      documentId: 'd9',
    });

    expect(outcome).toEqual({ ok: true, answer: { words: 12 } });
    expect(api.sent).toEqual([
      {
        path: '/api/v1/plugin-calls/word-count/count',
        body: { documentId: 'd1', input: { words: true } },
      },
    ]);
  });

  it('answers a failed call with the api’s code and message, as for a native section', async () => {
    api.answer = () =>
      Promise.resolve(
        Response.json(
          { code: 'plugin_call_failed', detail: 'Word count couldn’t count.' },
          { status: 502 },
        ),
      );
    const frame = askingFrame();

    expect(await frame.ask({ type: 'call', id: 7, name: 'count', input: null })).toMatchObject({
      ok: false,
      code: 'plugin_call_failed',
      message: expect.any(String) as string,
    });
  });

  it('reads the document page again on refresh', async () => {
    const frame = askingFrame();

    await frame.send({ type: 'refresh' });

    expect(refreshes).toBe(1);
  });

  it('draws a toast as a PaperStack toast, at most 3 in 10 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const frame = await drawnAskingFrame();

    for (const text of ['One', 'Two', 'Three', 'Four']) await frame.send({ type: 'toast', text });
    expect(screen.getAllByRole('status').map((toast) => toast.textContent)).toEqual([
      'One',
      'Two',
      'Three',
    ]);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    await frame.send({ type: 'toast', text: 'Five', tone: 'error' });
    expect(screen.getByRole('alert').textContent).toBe('Five');
  });

  /** Stubs the page's clipboard with `writeText`; gives back the text it was given. */
  function stubClipboard(writeText: (text: string) => Promise<void> = () => Promise.resolve()) {
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          copied.push(text);
          return writeText(text);
        },
      },
    });
    return copied;
  }

  it('writes exactly a copy message’s text to the clipboard and shows “Copied”', async () => {
    const copied = stubClipboard();
    const frame = askingFrame();

    await frame.send({ type: 'copy', text: 'Starbucks\n4.20 €' });

    expect(copied).toEqual(['Starbucks\n4.20 €']);
    expect(screen.getByRole('status').textContent).toBe('Copied');
  });

  it('says “Couldn’t copy” when the browser refuses the clipboard', async () => {
    stubClipboard(() => Promise.reject(new DOMException('Not allowed', 'NotAllowedError')));
    const frame = askingFrame();

    await frame.send({ type: 'copy', text: 'Starbucks' });

    expect(screen.getByRole('alert').textContent).toBe('Couldn’t copy');
  });

  it('counts each copy as a toast: one past 3 in 10 seconds copies nothing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const copied = stubClipboard();
    const frame = await drawnAskingFrame();

    await frame.send({ type: 'toast', text: 'Counted' });
    for (const text of ['One', 'Two', 'Three']) await frame.send({ type: 'copy', text });

    expect(copied).toEqual(['One', 'Two']);
  });

  it('drops a copy message that isn’t plain text, and logs it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const copied = stubClipboard();
    const frame = askingFrame();

    await frame.send({ type: 'copy', text: { html: '<b>x</b>' } });

    expect(copied).toEqual([]);
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it('refuses a message over 64 KB: a call fails as too large, anything else is dropped and logged', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const frame = askingFrame();
    const big = 'x'.repeat(64 * 1024);

    expect(await frame.ask({ type: 'call', id: 2, name: 'count', input: big })).toMatchObject({
      ok: false,
      code: 'request_too_large',
    });
    const copied = stubClipboard();
    await frame.send({ type: 'toast', text: big });
    await frame.send({ type: 'copy', text: big });

    expect(copied).toEqual([]);
    expect(api.sent).toEqual([]);
    expect(screen.queryByRole('status')).toBeNull();
    expect(logged).toHaveBeenCalledTimes(2);
    expect(String(logged.mock.calls[0]?.[0])).toContain('word-count');
  });

  it('fails the 21st waiting request at once as too busy', async () => {
    api.answer = () => new Promise(() => undefined);
    const frame = askingFrame();

    for (let id = 1; id <= 20; id += 1)
      await frame.send({ type: 'call', id, name: 'count', input: null });
    expect(await frame.ask({ type: 'call', id: 21, name: 'count', input: null })).toMatchObject({
      ok: false,
      code: 'too_busy',
    });
    expect(
      frame.received.filter((each) => (each as { type: string }).type === 'answer'),
    ).toHaveLength(1);
  });

  it('fails a request unanswered after 30 seconds as timed out, freeing its place', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.answer = () => new Promise(() => undefined);
    const frame = await drawnAskingFrame();

    for (let id = 1; id <= 20; id += 1)
      await frame.send({ type: 'call', id, name: 'count', input: null });
    act(() => {
      vi.advanceTimersByTime(29_000);
    });
    expect(frame.received.some((each) => (each as { type: string }).type === 'answer')).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    const answers = (await frame.messages(2 + 20)).slice(2);
    expect(answers).toHaveLength(20);
    for (const answer of answers)
      expect(answer).toMatchObject({ type: 'answer', outcome: { ok: false, code: 'timed_out' } });
    api.answer = () => Promise.resolve(Response.json({ answer: 'done' }));
    expect(await frame.ask({ type: 'call', id: 21, name: 'count', input: null })).toEqual({
      ok: true,
      answer: 'done',
    });
  });

  it('drops anything else it may not ask, and logs it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const frame = askingFrame();

    for (const type of ['navigate', 'open', 'download', 'clipboard', 'dialog'])
      await frame.send({ type, url: 'https://example.test' });
    expect(logged).toHaveBeenCalledTimes(5);
  });
});
