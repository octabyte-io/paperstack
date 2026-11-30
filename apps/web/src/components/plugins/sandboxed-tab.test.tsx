// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import type { paths } from '@/lib/api/schema.gen';
import { fakeFrame, hashOf } from '@/testing/fake-frame';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';
import { frameAddress, invoice, omar, wordCountUI } from '@/testing/word-count';

// A plugin tab of a plugin that isn't official (ADR 0107, ADR 0105): drawn by its plugin's frame
// page in a sandboxed frame that fills the tab and scrolls inside, in the "Not official ·
// sandboxed" card. The frame lives as long as its tab is picked, across documents.

/** The fake api: what `plugin-ui` lists. */
const api = vi.hoisted(() => ({ plugins: [] as unknown[] }));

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
        return Promise.resolve(Response.json({ items: [], nextCursor: null }));
      },
    }),
}));

const wordHistory = { key: 'words', title: 'Word history', call: null, kind: 'read' } as const;

/** Word count with only its tab, at its frame page `frame`. */
const wordCount = (frame = frameAddress) =>
  wordCountUI({ frame, sections: [], tabs: [wordHistory] });

const receipt = { ...invoice, id: 'd2', title: 'Receipt', fileName: 'Receipt.png' };

/** How tall the panel's body is, in the fake layout; nothing else has a height. */
const panelHeight = 700;
const clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight');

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
  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get(this: Element) {
      return this.hasAttribute('data-panel-body') ? panelHeight : 0;
    },
  });
  fakeScreenWidth(false);
  window.history.replaceState(null, '', '/?document=d1');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (clientHeight) Object.defineProperty(Element.prototype, 'clientHeight', clientHeight);
});

/** The Documents list of Invoice and Receipt, with Invoice's details panel open. */
function showPanel() {
  const events = userEvent.setup();
  render(
    <DocumentList
      folders={[]}
      topDocumentCount={2}
      firstPage={{ items: [invoice, receipt], nextCursor: null }}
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
  return events;
}

const panel = (title = 'Invoice') =>
  within(screen.getByRole('dialog', { name: `Details for ${title}` }));
const strip = (title?: string) => within(panel(title).getByRole('tablist', { name: 'Show' }));
const tabBody = (title?: string) => panel(title).getByRole('tabpanel', { name: 'Word history' });
const theFrame = () => screen.queryByTitle<HTMLIFrameElement>('Word history');

/** Picks the tab named `name` in the panel. */
async function pick(events: ReturnType<typeof userEvent.setup>, name: string) {
  await events.click(await strip().findByRole('tab', { name }));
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

/** The props messages our page sent the frame, in order. */
const propsSent = (received: unknown[]) =>
  received.filter((each) => (each as { type: string }).type === 'props');

describe('a sandboxed plugin tab', () => {
  it('draws the tab’s part of the frame page in the “Not official · sandboxed” card', async () => {
    const events = showPanel();

    await pick(events, 'Word history');

    const body = tabBody();
    expect(within(body).getByText('Not official · sandboxed')).toBeDefined();
    expect(within(body).queryByText('Official plugin')).toBeNull();
    const frame = within(body).getByTitle<HTMLIFrameElement>('Word history');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(frame.getAttribute('src')?.startsWith(`${frameAddress}#`)).toBe(true);
    expect(hashOf(frame).get('section')).toBe('words');
  });

  it('fills the room left in the panel, however tall its content, which scrolls inside', async () => {
    const events = showPanel();

    const { element, frame } = await openTab(events, 2000);

    // The panel's body is 700 px tall and the tab sits at its top in the fake layout; the card's
    // edge takes 1 px.
    await vi.waitFor(() => {
      expect(element.style.height).toBe('699px');
    });
    await frame.send({ type: 'resize', height: 50 });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(element.style.height).toBe('699px');
  });

  it('fills the tab while loading', async () => {
    const events = showPanel();

    await pick(events, 'Word history');

    expect(within(tabBody()).getByLabelText('Loading').style.minHeight).toBe('699px');
  });

  it('is closed when another tab is picked, and opened fresh on return', async () => {
    const events = showPanel();
    const { element } = await openTab(events);
    const firstCode = hashOf(element).get('code');

    await pick(events, 'Details');
    expect(theFrame()).toBeNull();
    await pick(events, 'Word history');

    const again = theFrame();
    expect(again).not.toBe(element);
    expect(again && hashOf(again).get('code')).not.toBe(firstCode);
  });

  it('is kept, with new props, when the person moves to another document', async () => {
    const events = showPanel();
    const { element, frame } = await openTab(events);

    await events.click(screen.getAllByTitle('Receipt')[0] as HTMLElement);

    expect(within(tabBody('Receipt')).getByTitle('Word history')).toBe(element);
    const sent = propsSent(await frame.messages(3));
    expect(sent.at(-1)).toMatchObject({ props: { document: { id: 'd2', title: 'Receipt' } } });
  });

  it('fills the tab once it stopped working', async () => {
    const events = showPanel();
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
    expect(stopped.style.minHeight).toBe('699px');
  });

  it('says its plugin was turned off once the re-read on focus no longer lists it', async () => {
    const events = showPanel();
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
    const events = showPanel();
    const { element } = await openTab(events);

    api.plugins = [wordCount(newAddress)];
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const reloaded = theFrame();
    expect(reloaded).not.toBe(element);
    expect(reloaded?.getAttribute('src')?.startsWith(`${newAddress}#`)).toBe(true);
    expect(strip().getByRole('tab', { name: 'Word history' }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });
});
