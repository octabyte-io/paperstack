// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import type { Document } from '@/document-list';
import type { paths } from '@/lib/api/schema.gen';
import type { PluginButton, PluginUI } from '@/plugin-ui';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

/**
 * The fake api: what `plugin-ui` lists, how each plugin call answers (by `<plugin>/<call>`), what
 * a document read answers, and the calls made.
 */
const api = vi.hoisted(() => ({
  plugins: [] as unknown[],
  calls: new Map<string, () => Promise<Response>>(),
  read: undefined as Record<string, unknown> | undefined,
  asked: [] as string[],
  refreshes: 0,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: () => {
      api.refreshes += 1;
    },
    push: () => undefined,
    replace: () => undefined,
  }),
  usePathname: () => '/',
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const { pathname } = new URL(request.url);
        api.asked.push(`${request.method} ${pathname}`);
        if (pathname === '/api/v1/plugin-ui')
          return Promise.resolve(Response.json({ plugins: api.plugins }));
        const call = /^\/api\/v1\/plugin-calls\/(.+)$/.exec(pathname);
        if (call) {
          const answer = api.calls.get(call[1] ?? '');
          return answer ? answer() : Promise.reject(new TypeError('offline'));
        }
        if (request.method === 'DELETE')
          return Promise.resolve(new Response(null, { status: 204 }));
        if (/^\/api\/v1\/documents\/[^/]+$/.test(pathname) && api.read)
          return Promise.resolve(Response.json(api.read));
        return Promise.resolve(Response.json({ items: [], nextCursor: null }));
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

const invoice = {
  id: 'd1',
  title: 'Invoice',
  fileName: 'Invoice.txt',
  description: '',
  mimeType: 'text/plain',
  sizeBytes: 12,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'edit',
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
const notes = { ...invoice, id: 'd2', title: 'Notes', fileName: 'Notes.txt' } satisfies Document;

const sayHello: PluginButton = {
  key: 'say-hello',
  label: 'Say hello',
  icon: 'hand',
  call: 'hello',
  kind: 'read',
  confirm: null,
};

/** Hello with `toolbar` as its toolbar and `actions` in the ⋯ menu. */
const hello = (toolbar: PluginButton[] = [sayHello], actions: PluginButton[] = []): PluginUI => ({
  name: 'hello',
  displayName: 'Hello',
  version: '1.0.0',
  file: null,
  css: null,
  frame: null,
  toolbar,
  actions,
  sections: [],
  tabs: [],
  facts: [],
  listActions: [],
  rowMenu: [],
});

const answer = (status: number, body: unknown) => () =>
  Promise.resolve(Response.json(body, { status }));

beforeEach(() => {
  api.plugins = [hello()];
  api.calls = new Map([['hello/hello', answer(200, { answer: { message: 'Hello, Sara Hill!' } })]]);
  api.read = undefined;
  api.asked = [];
  api.refreshes = 0;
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
});

/**
 * The Documents list of `items` with the details panel of `linked` open, for someone who may
 * download and, given `canDelete`, move to the trash.
 */
function showPanel(
  linked: Document = invoice,
  items: Document[] = [invoice, notes],
  { canDownload = true, canDelete = false } = {},
) {
  const events = userEvent.setup();
  render(
    <DocumentList
      folders={[]}
      topDocumentCount={items.length}
      firstPage={{ items, nextCursor: null }}
      limits={limits}
      canEdit
      canDownload={canDownload}
      canCreateTags={false}
      canDelete={canDelete}
      canManageFolders={false}
      canDeleteFolders={false}
      accessManager={undefined}
      canUpload={false}
      topLevel="delete"
      linked={linked}
    />,
  );
  return events;
}

const details = (title = 'Invoice') =>
  within(screen.getByRole('dialog', { name: `Details for ${title}` }));
const readsOfPluginUI = () => api.asked.filter((each) => each === 'GET /api/v1/plugin-ui').length;

describe('a plugin’s toolbar button', () => {
  it('shows in the details panel header as an icon named by its label, and in the viewer’s top bar', async () => {
    const events = showPanel();

    const icon = await details().findByRole('button', { name: 'Say hello' });
    expect(icon.getAttribute('title')).toBe('Say hello');
    await events.click(details().getByRole('button', { name: 'Preview' }));
    const viewer = within(screen.getByRole('dialog', { name: 'Preview of Invoice' }));
    expect(viewer.getByRole('button', { name: 'Say hello' }).textContent).toBe('Say hello');
  });

  it('is hidden where the person’s level is too low for its call, and where plugins can’t see the document', async () => {
    api.plugins = [hello([{ ...sayHello, kind: 'change' }])];
    showPanel({ ...invoice, level: 'download' });
    await waitFor(() => {
      expect(readsOfPluginUI()).toBe(1);
    });
    expect(details().queryByRole('button', { name: 'Say hello' })).toBeNull();
    cleanup();
    api.plugins = [hello()];
    showPanel({ ...invoice, pluginsCanSee: false, limited: true });
    await waitFor(() => {
      expect(readsOfPluginUI()).toBe(2);
    });
    expect(details().queryByRole('button', { name: 'Say hello' })).toBeNull();
  });

  it('runs its call with a spinner, greyed out, then shows the answer as a toast', async () => {
    let answerNow: () => void = () => undefined;
    api.calls.set(
      'hello/hello',
      () =>
        new Promise((resolve) => {
          answerNow = () => {
            resolve(Response.json({ answer: { message: 'Hello, Sara Hill!' } }));
          };
        }),
    );
    const events = showPanel();
    const icon = await details().findByRole('button', { name: 'Say hello' });

    await events.click(icon);
    expect(icon.hasAttribute('disabled')).toBe(true);
    expect(icon.querySelector('.animate-spin')).not.toBeNull();
    act(() => {
      answerNow();
    });
    expect((await screen.findByRole('status')).textContent).toContain('Hello, Sara Hill!');
    expect(icon.hasAttribute('disabled')).toBe(false);
    expect(api.asked).toContain('POST /api/v1/plugin-calls/hello/hello');
    expect(api.refreshes).toBe(0);
  });

  it('asks its confirm question first, running nothing until confirmed', async () => {
    api.plugins = [hello([{ ...sayHello, confirm: 'Say hello to this document?' }])];
    const events = showPanel();

    await events.click(await details().findByRole('button', { name: 'Say hello' }));
    const question = screen.getByRole('alertdialog', { name: 'Say hello to this document?' });
    expect(api.asked).not.toContain('POST /api/v1/plugin-calls/hello/hello');
    await events.click(within(question).getByRole('button', { name: 'Say hello' }));
    expect((await screen.findByRole('status')).textContent).toContain('Hello, Sara Hill!');
  });

  it('refreshes the page after a change call, showing the document as read again', async () => {
    api.plugins = [hello([{ ...sayHello, kind: 'change', label: 'Stamp', call: 'stamp' }])];
    api.calls.set('hello/stamp', answer(200, { answer: 'Stamped' }));
    api.read = { ...invoice, title: 'Invoice (stamped)' };
    const events = showPanel();

    await events.click(await details().findByRole('button', { name: 'Stamp' }));
    expect((await screen.findByRole('status')).textContent).toContain('Stamped');
    await waitFor(() => {
      expect(api.refreshes).toBe(1);
    });
    expect(await details('Invoice (stamped)').findByText('Invoice (stamped)')).toBeDefined();
  });

  it('words a plugin that can’t answer right now', async () => {
    api.calls.set('hello/hello', answer(503, { code: 'plugin_unavailable', detail: 'x' }));
    const events = showPanel();

    await events.click(await details().findByRole('button', { name: 'Say hello' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Hello can’t answer right now, try again',
    );
  });

  it('removes the plugin’s entries at once on a 409, saying it was turned off', async () => {
    api.calls.set('hello/hello', answer(409, { code: 'plugin_off', detail: 'Hello is off.' }));
    const events = showPanel();

    await events.click(await details().findByRole('button', { name: 'Say hello' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Hello was turned off');
    expect(details().queryByRole('button', { name: 'Say hello' })).toBeNull();
  });

  it('reads the plugin UI again when another document opens and when the tab gets focus back', async () => {
    const events = showPanel();
    await details().findByRole('button', { name: 'Say hello' });
    expect(readsOfPluginUI()).toBe(1);

    await events.click(
      within(screen.getByRole('row', { name: /Notes/ })).getAllByRole('cell')[1] as HTMLElement,
    );
    await waitFor(() => {
      expect(readsOfPluginUI()).toBe(2);
    });
    api.plugins = [];
    fireEvent.focus(window);
    await waitFor(() => {
      expect(details('Notes').queryByRole('button', { name: 'Say hello' })).toBeNull();
    });
    expect(readsOfPluginUI()).toBe(3);
  });
});

const stamp: PluginButton = {
  key: 'stamp',
  label: 'Stamp',
  icon: 'stamp',
  call: 'stamp',
  kind: 'change',
  confirm: null,
};

/** Opens the details panel's ⋯ menu: the menu. */
async function openMenu(events: ReturnType<typeof userEvent.setup>) {
  await events.click(await details().findByRole('button', { name: 'More' }));
  return within(await screen.findByRole('menu'));
}

/** Invoice, at a level that lets the person move it to the trash. */
const deletable = { ...invoice, level: 'delete' } satisfies Document;

describe('the details panel’s ⋯ menu', () => {
  beforeEach(() => {
    api.plugins = [hello([], [stamp])];
    api.calls.set('hello/stamp', answer(200, { answer: 'Stamped' }));
  });

  it('lists a plugin’s action items among the core ones, each with the plugin’s name in grey', async () => {
    const events = showPanel(deletable, [deletable, notes], { canDelete: true });

    const menu = await openMenu(events);
    const item = await menu.findByRole('menuitem', { name: /Stamp/ });
    expect(within(item).getByText('Hello').className).toContain('text-ink-3');
    expect(menu.getAllByRole('menuitem').map((each) => each.textContent)).toEqual([
      'Download',
      'StampHello',
      'Move to trash',
    ]);
  });

  it('is left out when it would be empty, and holds only the plugin’s items when nothing core may be done', async () => {
    api.plugins = [hello()];
    showPanel(invoice, [invoice, notes], { canDownload: false });
    await details().findByRole('button', { name: 'Say hello' });
    expect(details().queryByRole('button', { name: 'More' })).toBeNull();
    cleanup();

    api.plugins = [hello([], [stamp])];
    const events = showPanel(invoice, [invoice, notes], { canDownload: false });
    const menu = await openMenu(events);
    expect(menu.getAllByRole('menuitem').map((each) => each.textContent)).toEqual(['StampHello']);
  });

  it('runs an item’s call with a spinner, taking no second click, then toasts and refreshes after a change call', async () => {
    let answerNow: () => void = () => undefined;
    api.calls.set(
      'hello/stamp',
      () =>
        new Promise((resolve) => {
          answerNow = () => {
            resolve(Response.json({ answer: 'Stamped' }));
          };
        }),
    );
    api.read = { ...invoice, title: 'Invoice (stamped)' };
    const events = showPanel();

    await events.click((await openMenu(events)).getByRole('menuitem', { name: /Stamp/ }));
    const again = (await openMenu(events)).getByRole('menuitem', { name: /Stamp/ });
    expect(again.getAttribute('aria-disabled')).toBe('true');
    expect(again.querySelector('.animate-spin')).not.toBeNull();
    act(() => {
      answerNow();
    });
    expect((await screen.findByRole('status')).textContent).toContain('Stamped');
    expect(
      api.asked.filter((each) => each === 'POST /api/v1/plugin-calls/hello/stamp'),
    ).toHaveLength(1);
    await waitFor(() => {
      expect(api.refreshes).toBe(1);
    });
    expect(await details('Invoice (stamped)').findByText('Invoice (stamped)')).toBeDefined();
  });

  it('asks an item’s confirm question first', async () => {
    api.plugins = [hello([], [{ ...stamp, confirm: 'Stamp this document?' }])];
    const events = showPanel();

    await events.click((await openMenu(events)).getByRole('menuitem', { name: /Stamp/ }));
    const question = await screen.findByRole('alertdialog', { name: 'Stamp this document?' });
    expect(api.asked).not.toContain('POST /api/v1/plugin-calls/hello/stamp');
    await events.click(within(question).getByRole('button', { name: 'Stamp' }));
    expect((await screen.findByRole('status')).textContent).toContain('Stamped');
  });

  it('drops the plugin’s items at once on a 409, saying it was turned off', async () => {
    api.calls.set('hello/stamp', answer(409, { code: 'plugin_off', detail: 'Hello is off.' }));
    const events = showPanel();

    await events.click((await openMenu(events)).getByRole('menuitem', { name: /Stamp/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('Hello was turned off');
    const menu = await openMenu(events);
    expect(menu.queryByRole('menuitem', { name: /Stamp/ })).toBeNull();
  });

  it('keeps the core items working: Download saves the file, Move to trash moves it at once with Undo', async () => {
    api.plugins = [];
    const events = showPanel(deletable, [deletable, notes], { canDelete: true });

    const menu = await openMenu(events);
    const download = menu.getByRole('menuitem', { name: 'Download' });
    expect(download.getAttribute('href')).toBe('/api/v1/documents/d1/download');
    expect(download.hasAttribute('download')).toBe(true);
    await events.click(menu.getByRole('menuitem', { name: 'Move to trash' }));
    const toast = await screen.findByText('Moved to trash');
    expect(toast.closest('[role="status"]')?.textContent).toContain('Undo');
    expect(api.asked).toContain('DELETE /api/v1/documents/d1');
  });
});

describe('a plugin that isn’t official', () => {
  /**
   * Word count as `plugin-ui` lists a plugin that isn't official: its buttons, but no UI file
   * address and no section.
   */
  const wordCount: PluginUI = {
    name: 'word-count',
    displayName: 'Word count',
    version: '0.3.0',
    file: null,
    css: null,
    frame: null,
    toolbar: [{ ...sayHello, key: 'count', label: 'Count words', call: 'count' }],
    actions: [{ ...stamp, key: 'recount', label: 'Count again', call: 'recount', kind: 'read' }],
    sections: [],
    tabs: [],
    facts: [],
    listActions: [],
    rowMenu: [],
  };

  beforeEach(() => {
    api.plugins = [wordCount];
    api.calls.set('word-count/count', answer(200, { answer: '412 words' }));
    api.calls.set('word-count/recount', answer(200, { answer: '413 words' }));
  });

  it('shows its toolbar button, and a click runs its call with the usual toast', async () => {
    const events = showPanel();

    await events.click(await details().findByRole('button', { name: 'Count words' }));
    expect((await screen.findByRole('status')).textContent).toContain('412 words');
    expect(api.asked).toContain('POST /api/v1/plugin-calls/word-count/count');
  });

  it('lists its item in the ⋯ menu with its name, and a click runs its call with the usual toast', async () => {
    const events = showPanel();

    const item = (await openMenu(events)).getByRole('menuitem', { name: /Count again/ });
    expect(within(item).getByText('Word count')).toBeDefined();
    await events.click(item);
    expect((await screen.findByRole('status')).textContent).toContain('413 words');
    expect(api.asked).toContain('POST /api/v1/plugin-calls/word-count/recount');
  });
});
