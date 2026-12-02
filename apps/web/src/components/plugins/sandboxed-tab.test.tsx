// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentPage } from '@/components/documents/document-page';
import type { paths } from '@/lib/api/schema.gen';
import { fakeFrame, hashOf } from '@/testing/fake-frame';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';
import { frameAddress, invoice, omar, wordCountUI } from '@/testing/word-count';

// A plugin tab of a plugin that isn't official (ADR 0107, ADR 0105), on the document page: drawn
// by its plugin's frame page in a sandboxed frame, in the "Not official · sandboxed" card. The
// frame lives as long as its tab is picked.

/** The fake api: what `plugin-ui` lists. */
const api = vi.hoisted(() => ({ plugins: [] as unknown[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/documents/d1',
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const { pathname } = new URL(request.url);
        if (pathname === '/api/v1/plugin-ui')
          return Promise.resolve(Response.json({ plugins: api.plugins }));
        return Promise.resolve(Response.json({ items: [], nextCursor: null }));
      },
    }),
}));

const wordHistory = { key: 'words', title: 'Word history', call: null, kind: 'read' } as const;

/** Word count with only its tab, at its frame page `frame`. */
const wordCount = (frame = frameAddress) =>
  wordCountUI({ frame, sections: [], tabs: [wordHistory] });

beforeEach(() => {
  api.plugins = [wordCount()];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  // A frame that starts again is checked first: its page is still there.
  vi.stubGlobal('fetch', () => Promise.resolve(new Response('', { status: 200 })));
  fakeScreenWidth(false);
  window.history.replaceState(null, '', '/documents/d1');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Invoice's document page. */
function showPage() {
  const events = userEvent.setup();
  render(
    <DocumentPage
      document={invoice}
      folders={[]}
      limits={limits}
      topLevel="view"
      canEdit={false}
      canDownload
      canCreateTags={false}
      canDelete={false}
      person={omar}
    />,
  );
  return events;
}

const strip = () => within(screen.getByRole('tablist', { name: 'Show' }));
const tabBody = () => screen.getByRole('tabpanel', { name: 'Word history' });
const theFrame = () => screen.queryByTitle<HTMLIFrameElement>('Word history');

/** Picks the tab named `name`: the page's own, or a plugin's from "More". */
async function pick(events: ReturnType<typeof userEvent.setup>, name: string) {
  const own = strip().queryByRole('tab', { name });
  if (own) {
    await events.click(own);
    return;
  }
  await events.click(await strip().findByRole('tab', { name: 'More' }));
  await events.click(await screen.findByRole('menuitemradio', { name }));
}

/** Opens Word history and readies its frame, drawn `height` px tall inside. */
async function openTab(events: ReturnType<typeof userEvent.setup>, height = 2000) {
  await pick(events, 'Word history');
  const element = theFrame();
  if (!element) throw new Error('No frame in the tab.');
  const frame = fakeFrame(element);
  frame.ready();
  await frame.messages(2);
  await frame.send({ type: 'resize', height });
  return { element, frame };
}

describe('a sandboxed plugin tab', () => {
  it('draws the tab’s part of the frame page in the “Not official · sandboxed” card', async () => {
    const events = showPage();

    await pick(events, 'Word history');

    const body = tabBody();
    expect(within(body).getByText('Not official · sandboxed')).toBeDefined();
    expect(within(body).queryByText('Official plugin')).toBeNull();
    const frame = within(body).getByTitle<HTMLIFrameElement>('Word history');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(frame.getAttribute('src')?.startsWith(`${frameAddress}#`)).toBe(true);
    expect(hashOf(frame).get('section')).toBe('words');
  });

  it('shows that it is loading until its frame is ready', async () => {
    const events = showPage();

    await pick(events, 'Word history');

    expect(within(tabBody()).getByLabelText('Loading')).toBeDefined();
  });

  it('is closed when another tab is picked, and opened fresh on return', async () => {
    const events = showPage();
    const { element } = await openTab(events);
    const firstCode = hashOf(element).get('code');

    await pick(events, 'Details');
    expect(theFrame()).toBeNull();
    await pick(events, 'Word history');

    const again = theFrame();
    expect(again).not.toBe(element);
    expect(again && hashOf(again).get('code')).not.toBe(firstCode);
  });

  it('says so once it stopped working', async () => {
    const events = showPage();
    const { frame } = await openTab(events);
    await frame.send({ type: 'crashed', message: 'No words here' });
    // Started again once quietly; it breaks again.
    const restarted = fakeFrame(
      await vi.waitFor(() => theFrame() ?? Promise.reject(new Error('Not started again yet.'))),
    );
    restarted.ready();
    await restarted.messages(2);
    await restarted.send({ type: 'crashed', message: 'No words here' });

    const stopped = await within(tabBody()).findByRole('alert');
    expect(stopped.textContent).toContain('Word count stopped working.');
  });

  it('says its plugin was turned off once the re-read on focus no longer lists it', async () => {
    const events = showPage();
    await openTab(events);

    api.plugins = [];
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(await within(tabBody()).findByText('Word count was turned off')).toBeDefined();
    expect(theFrame()).toBeNull();
  });

  it('reloads its frame in place at a new frame page address from the re-read', async () => {
    const newAddress = '/api/v1/plugins/word-count/ui/9b8e7d/frame';
    const events = showPage();
    const { element } = await openTab(events);

    api.plugins = [wordCount(newAddress)];
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const reloaded = theFrame();
    expect(reloaded).not.toBe(element);
    expect(reloaded?.getAttribute('src')?.startsWith(`${newAddress}#`)).toBe(true);
    expect(strip().getByRole('tab', { name: 'More' }).getAttribute('aria-selected')).toBe('true');
  });
});
