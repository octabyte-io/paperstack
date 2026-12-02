// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { type ReactNode, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentPage } from '@/components/documents/document-page';
import { PluginFileLoading } from '@/components/plugins/plugin-sections';
import type { Document } from '@/document-list';
import type { paths } from '@/lib/api/schema.gen';
import type { PluginUI } from '@/plugin-ui';
import type { PersonLooking } from '@/signed-in';
import {
  answerInvoice,
  fakeScreenFetch,
  ReadingThroughApi,
  readThrough,
} from '@/testing/screen-fetch';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

/** The fake api: what `plugin-ui` lists, how each plugin call answers, and the calls made. */
const api = vi.hoisted(() => ({
  plugins: [] as unknown[],
  calls: new Map<string, () => Promise<Response>>(),
  asked: [] as string[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/documents/d1',
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const { pathname } = new URL(request.url);
        api.asked.push(`${request.method} ${pathname}`);
        if (pathname === '/api/v1/plugin-ui') return Response.json({ plugins: api.plugins });
        const call = /^\/api\/v1\/plugin-calls\/(.+)$/.exec(pathname);
        if (call) {
          const answer = api.calls.get(call[1] ?? '');
          return answer ? answer() : Promise.reject(new TypeError('offline'));
        }
        return Response.json({ items: [], nextCursor: null });
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

const invoice = {
  id: 'd1',
  title: 'Invoice',
  fileName: 'Invoice.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 12,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'view',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-09-10T12:00:00.000Z',
  createdBy: sara,
  updatedAt: '2026-09-10T12:00:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: null,
  values: [],
} satisfies Document;

/** A plugin with one tab, `title`, whose component is `key` in its UI file. */
const withTab = (name: string, displayName: string, title: string, key = 'history'): PluginUI => ({
  name,
  displayName,
  version: '1.0.0',
  file: `/api/v1/plugins/${name}/ui/3f9a1c.js`,
  css: null,
  frame: null,
  toolbar: [],
  actions: [],
  sections: [],
  tabs: [{ key, title, call: null, kind: 'read' }],
  facts: [],
  listActions: [],
  rowMenu: [],
});

const autoTag = withTab('auto-tag', 'Auto-tag', 'Auto-tag history');

const omar: PersonLooking = {
  id: 'u7',
  name: 'Omar Ali',
  role: 'viewer',
  can: ['documents.view'],
};

/** The tab props as a fake tab reads them. */
interface Props {
  document: { title: string; extension: string };
  person: { name: string; role: string };
  can: (action: string) => boolean;
  call: (name: string, input: unknown) => Promise<{ ok: boolean; code?: string }>;
  refresh: () => void;
  plugin: { name: string; version: string };
}

/** A fake UI file whose tab `history` is `history`. */
const fileWith = (history: (props: Props) => ReactNode) => ({ default: { tabs: { history } } });

/** A tab that says what it was given. */
function Telling({ document, person, can, plugin }: Props) {
  return (
    <p>
      {document.title} ({document.extension}) for {person.name}, a {person.role}
      {can('documents.view') ? ', who may view' : ''} · {plugin.name} {plugin.version}
    </p>
  );
}

let load: ReturnType<typeof vi.fn<(address: string) => Promise<unknown>>>;

beforeEach(() => {
  api.plugins = [autoTag];
  api.calls = new Map();
  api.asked = [];
  load = vi.fn(() => Promise.resolve(fileWith(Telling)));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  fakeScreenWidth(false);
  window.history.replaceState(null, '', '/documents/d1');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The document page of `shown`, for `person`. */
function showPage(shown: Document = invoice, person: PersonLooking | undefined = omar) {
  const events = userEvent.setup();
  render(
    <PluginFileLoading value={load}>
      <DocumentPage
        document={shown}
        folders={[]}
        limits={limits}
        topLevel="view"
        canEdit={false}
        canDownload
        canCreateTags={false}
        canDelete={false}
        person={person}
      />
    </PluginFileLoading>,
  );
  return events;
}

const strip = () => within(screen.getByRole('tablist', { name: 'Show' }));
const tabNames = () =>
  strip()
    .getAllByRole('tab')
    .map((tab) => tab.textContent);
const readsOfPluginUI = () => api.asked.filter((each) => each === 'GET /api/v1/plugin-ui').length;

/** The plugins' tabs listed under "More", as its menu shows them; the menu closes again. */
async function moreTabs(events: ReturnType<typeof userEvent.setup>) {
  await events.click(await strip().findByRole('tab', { name: 'More' }));
  const items = await screen.findAllByRole('menuitemradio');
  await events.keyboard('{Escape}');
  return items;
}

/** Opens the plugin tab named `name` from "More". */
async function openTab(events: ReturnType<typeof userEvent.setup>, name: string) {
  await events.click(await strip().findByRole('tab', { name: 'More' }));
  await events.click(await screen.findByRole('menuitemradio', { name }));
  return screen.getByRole('tabpanel', { name });
}

describe('a plugin tab', () => {
  it('sits under “More” after the page’s own tabs, plugins A–Z by shown name, the fixed name breaking ties', async () => {
    api.plugins = [
      withTab('notes', 'Notes', 'Notes'),
      autoTag,
      withTab('bills-b', 'Bills', 'Lines b'),
      withTab('bills-a', 'Bills', 'Lines a'),
    ];
    const events = showPage();

    const items = await moreTabs(events);
    expect(tabNames()).toEqual(['Details', 'Access', 'Versions', 'More']);
    expect(items.map((item) => item.textContent)).toEqual([
      'Auto-tag history',
      'Lines a',
      'Lines b',
      'Notes',
    ]);
  });

  it('shows as selected once picked from “More”', async () => {
    api.plugins = [withTab('notes', 'Notes', 'Notes'), autoTag];
    const events = showPage();

    await openTab(events, 'Notes');

    expect(strip().getByRole('tab', { name: 'More' }).getAttribute('aria-selected')).toBe('true');
    expect(strip().getByRole('tab', { name: 'Details' }).getAttribute('aria-selected')).toBe(
      'false',
    );
    expect(screen.getByRole('tabpanel', { name: 'Notes' })).toBeDefined();
    await events.click(strip().getByRole('tab', { name: 'More' }));
    expect(
      (await screen.findByRole('menuitemradio', { name: 'Notes' })).getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('shows a long title cut at 20 characters, with the full title on hover', async () => {
    api.plugins = [withTab('bills', 'Bills', 'Invoice lines read from the scan')];
    const events = showPage();

    const [tab] = await moreTabs(events);
    expect(tab?.textContent).toBe('Invoice lines read…');
    expect(tab?.getAttribute('title')).toBe('Invoice lines read from the scan');
  });

  it('loads its plugin’s UI file only when the tab is opened', async () => {
    const events = showPage();
    await strip().findByRole('tab', { name: 'More' });
    await waitFor(() => {
      expect(readsOfPluginUI()).toBe(1);
    });
    expect(load).not.toHaveBeenCalled();

    const body = await openTab(events, 'Auto-tag history');

    expect(
      await within(body).findByText(
        'Invoice (pdf) for Omar Ali, a viewer, who may view · auto-tag 1.0.0',
      ),
    ).toBeDefined();
    expect(load).toHaveBeenCalledWith('/api/v1/plugins/auto-tag/ui/3f9a1c.js');
  });

  it('reads the api through api as a section does: as the person looking, naming its plugin', async () => {
    const browser = fakeScreenFetch();
    answerInvoice(browser);
    load.mockResolvedValue({ default: { tabs: { history: ReadingThroughApi } } });
    const events = showPage();

    const body = await openTab(events, 'Auto-tag history');

    expect(await within(body).findByText('Read Invoice')).toBeDefined();
    expect(browser.sent).toEqual(readThrough('auto-tag'));
  });

  it('sits in the “Official plugin” card, what the plugin draws marked as its own', async () => {
    const events = showPage();

    const body = await openTab(events, 'Auto-tag history');

    expect(within(body).getByText('Official plugin')).toBeDefined();
    await within(body).findByText(/for Omar Ali/);
    expect(body.querySelector('[data-plugin="auto-tag"]')?.textContent).toContain('Omar Ali');
  });

  it('says “Couldn’t load” when its file fails to load', async () => {
    load.mockRejectedValue(new Error('404'));
    const events = showPage();

    const body = await openTab(events, 'Auto-tag history');

    expect(await within(body).findByText('Couldn’t load')).toBeDefined();
  });

  it('says “Couldn’t show this part” when it throws, and Try again draws it afresh', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let broken = true;
    load.mockResolvedValue(
      fileWith(function Flaky(props: Props) {
        if (broken) throw new Error('Out of tags');
        return <Telling {...props} />;
      }),
    );
    const events = showPage();
    const body = await openTab(events, 'Auto-tag history');

    expect(await within(body).findByText('Couldn’t show this part')).toBeDefined();
    broken = false;
    await events.click(within(body).getByRole('button', { name: 'Try again' }));
    expect(await within(body).findByText(/for Omar Ali/)).toBeDefined();
  });

  it('says “Couldn’t show this part” when its file lacks the tab’s key', async () => {
    load.mockResolvedValue({ default: { sections: { history: Telling } } });
    const events = showPage();

    const body = await openTab(events, 'Auto-tag history');

    expect(await within(body).findByText('Couldn’t show this part')).toBeDefined();
  });

  it('says its plugin was turned off once the re-read on focus no longer lists it, keeping its place until another tab is picked', async () => {
    const events = showPage();
    await within(await openTab(events, 'Auto-tag history')).findByText(/for Omar Ali/);

    api.plugins = [];
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    const body = screen.getByRole('tabpanel', { name: 'Auto-tag history' });
    expect(await within(body).findByText('Auto-tag was turned off')).toBeDefined();
    expect(tabNames()).toEqual(['Details', 'Access', 'Versions', 'More']);
    await events.click(strip().getByRole('tab', { name: 'Details' }));
    expect(tabNames()).toEqual(['Details', 'Access', 'Versions']);
  });

  it('says its plugin was turned off when a call of it is refused with 409', async () => {
    api.calls.set('auto-tag/history', () =>
      Promise.resolve(
        Response.json(
          {
            type: 'about:blank',
            title: 'Conflict',
            status: 409,
            code: 'plugin_off',
            detail: 'Auto-tag is off right now.',
          },
          { status: 409 },
        ),
      ),
    );
    load.mockResolvedValue(
      fileWith(function Asking({ call }: Props) {
        const [said, setSaid] = useState('');
        useEffect(() => {
          void call('history', {}).then((outcome) => {
            setSaid(outcome.code ?? '');
          });
        }, [call]);
        return <p>Asked {said}</p>;
      }),
    );
    const events = showPage();

    const body = await openTab(events, 'Auto-tag history');

    expect(await within(body).findByText('Auto-tag was turned off')).toBeDefined();
  });

  it('is left out where plugins can’t see the document', async () => {
    showPage({ ...invoice, limited: true, pluginsCanSee: false });
    await waitFor(() => {
      expect(readsOfPluginUI()).toBe(1);
    });

    expect(tabNames()).toEqual(['Details', 'Access', 'Versions']);
  });

  it('is left out for someone who may not view documents', async () => {
    showPage(invoice, { ...omar, can: [] });
    await waitFor(() => {
      expect(readsOfPluginUI()).toBe(1);
    });

    expect(tabNames()).toEqual(['Details', 'Access', 'Versions']);
  });
});
