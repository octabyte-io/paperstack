// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import type { paths } from '@/lib/api/schema.gen';
import type { PluginButton } from '@/plugin-ui';
import { fakeFrame } from '@/testing/fake-frame';
import { fakeScreenFetch } from '@/testing/screen-fetch';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';
import { invoice, omar, wordCountUI } from '@/testing/word-count';

// A sandboxed section whose plugin is turned off while it is open (ADR 0101, ADR 0105): no live
// push, so it learns on its next refused request or the next `plugin-ui` re-read; then the
// section, its buttons and its menu items go with the turned-off note, and every request it was
// waiting on fails at once.

/** The fake api: what `plugin-ui` lists, and how each plugin call answers. */
const api = vi.hoisted(() => ({
  plugins: [] as unknown[],
  calls: new Map<string, () => Promise<Response>>(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/',
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const { pathname } = new URL(request.url);
        if (pathname === '/api/v1/plugin-ui')
          return Promise.resolve(Response.json({ plugins: api.plugins }));
        const call = /^\/api\/v1\/plugin-calls\/(.+)$/u.exec(pathname);
        const answer = call ? api.calls.get(call[1] ?? '') : undefined;
        if (answer) return answer();
        return Promise.resolve(Response.json({ items: [], nextCursor: null }));
      },
    }),
}));

const count: PluginButton = {
  key: 'count',
  label: 'Count words',
  icon: 'hand',
  call: 'count',
  kind: 'read',
  confirm: null,
};

/** Word count with its section, a toolbar button and a ⋯ menu item. */
const wordCount = wordCountUI({
  toolbar: [count],
  actions: [{ ...count, key: 'recount', label: 'Count again', call: 'recount' }],
});

beforeEach(() => {
  api.plugins = [wordCount];
  api.calls = new Map([['word-count/count', () => new Promise<Response>(() => undefined)]]);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  fakeScreenWidth(false);
  window.history.replaceState(null, '', '/?document=d1');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The Documents list with Invoice's details panel open, Word count's frame ready in it. */
async function showPanel() {
  const events = userEvent.setup();
  render(
    <DocumentList
      folders={[]}
      topDocumentCount={1}
      firstPage={{ items: [invoice], nextCursor: null }}
      limits={limits}
      canEdit={false}
      canDownload
      canCreateTags={false}
      canDelete={false}
      canManageFolders={false}
      canDeleteFolders={false}
      accessManager={undefined}
      canUpload={false}
      topLevel="view"
      linked={invoice}
      person={omar}
    />,
  );
  const shown = await details().findByRole('region', { name: 'Word count' });
  const frame = fakeFrame(within(shown).getByTitle<HTMLIFrameElement>('Word count'));
  frame.ready();
  await frame.messages(2);
  return { events, frame };
}

const details = () => within(screen.getByRole('dialog', { name: 'Details for Invoice' }));

/** Answers of our page to the frame's requests, by id. */
const answersOf = (received: unknown[]) =>
  received.filter((each) => (each as { type: string }).type === 'answer');

/** Checks Word count's button and ⋯ menu item show (a viewer has no other menu items). */
async function expectEntries(events: ReturnType<typeof userEvent.setup>) {
  expect(details().getByRole('button', { name: 'Count words' })).toBeDefined();
  await events.click(details().getByRole('button', { name: 'More' }));
  expect(await screen.findByRole('menuitem', { name: /Count again/u })).toBeDefined();
  await events.keyboard('{Escape}');
}

/** Checks Word count's section, button and menu item are gone, with the turned-off note. */
async function expectGone() {
  expect((await screen.findByRole('alert')).textContent).toContain('Word count was turned off');
  expect(details().queryByRole('region', { name: 'Word count' })).toBeNull();
  expect(details().queryByRole('button', { name: 'Count words' })).toBeNull();
  expect(details().queryByRole('button', { name: 'More' })).toBeNull();
}

describe('a sandboxed section whose plugin was turned off', () => {
  it('goes, with its buttons and menu items, when a request of its frame is refused, failing what it waits on at once', async () => {
    const { events, frame } = await showPanel();
    await expectEntries(events);
    await frame.send({ type: 'call', id: 1, name: 'count', input: null });
    api.calls.set('word-count/recount', () =>
      Promise.resolve(
        Response.json({ code: 'plugin_off', detail: 'Word count is off.' }, { status: 409 }),
      ),
    );

    expect(await frame.ask({ type: 'call', id: 2, name: 'recount', input: null })).toMatchObject({
      ok: false,
      code: 'plugin_off',
    });

    await expectGone();
    expect(answersOf(await frame.messages(4))).toEqual([
      { type: 'answer', id: 2, outcome: expect.objectContaining({ code: 'plugin_off' }) as object },
      {
        type: 'answer',
        id: 1,
        outcome: { ok: false, code: 'turned_off', message: expect.any(String) as string },
      },
    ]);
  });

  it('goes when an api request of its frame is refused as the plugin not on, failing what it waits on at once', async () => {
    const browser = fakeScreenFetch();
    const { frame } = await showPanel();
    await frame.send({ type: 'call', id: 1, name: 'count', input: null });
    browser.answer = () =>
      Promise.resolve(
        Response.json(
          { code: 'plugin_not_enabled', detail: 'Word count is turned off.' },
          { status: 403 },
        ),
      );

    expect(
      await frame.ask({ type: 'api', id: 2, method: 'GET', path: '/api/v1/documents/d1/text' }),
    ).toMatchObject({ ok: true, status: 403 });

    await expectGone();
    expect(answersOf(await frame.messages(4))).toEqual([
      { type: 'answer', id: 2, outcome: expect.objectContaining({ status: 403 }) as object },
      { type: 'answer', id: 1, outcome: expect.objectContaining({ code: 'turned_off' }) as object },
    ]);
  });

  it('goes when the re-read on focus no longer lists its plugin, failing what it waits on at once', async () => {
    const { events, frame } = await showPanel();
    await expectEntries(events);
    await frame.send({ type: 'call', id: 1, name: 'count', input: null });
    api.plugins = [];

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    await expectGone();
    expect(answersOf(await frame.messages(3))).toEqual([
      { type: 'answer', id: 1, outcome: expect.objectContaining({ code: 'turned_off' }) as object },
    ]);
  });
});
