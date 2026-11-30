// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import type { Document } from '@/document-list';
import type { FolderLevel } from '@/levels';
import type { paths } from '@/lib/api/schema.gen';
import type { PluginButton, PluginUI } from '@/plugin-ui';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

/**
 * The fake api: what `plugin-ui` lists, how each plugin call answers (by `<plugin>/<call>`; held
 * back while `holding`), the calls run and the document reads made.
 */
const api = vi.hoisted(() => ({
  plugins: [] as unknown[],
  answers: new Map<string, { status: number; body: unknown }>(),
  holding: undefined as Promise<void> | undefined,
  calls: [] as { path: string; body: unknown }[],
  asked: [] as string[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/',
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const { pathname } = new URL(request.url);
        api.asked.push(`${request.method} ${pathname}`);
        if (pathname === '/api/v1/plugin-ui') return Response.json({ plugins: api.plugins });
        const call = /^\/api\/v1\/plugin-calls\/([^/]+)\/([^/]+)$/.exec(pathname);
        if (call && request.method === 'POST') {
          const path = `${call[1] ?? ''}/${call[2] ?? ''}`;
          api.calls.push({ path, body: await request.json() });
          await api.holding;
          const answer = api.answers.get(path) ?? { status: 200, body: { answer: 'Done it' } };
          return Response.json(answer.body, { status: answer.status });
        }
        const read = /^\/api\/v1\/documents\/([\w-]+)$/.exec(pathname);
        const listed = items.find(({ id }) => id === read?.[1]);
        if (listed) return Response.json(listed);
        return Response.json({ items: [], nextCursor: null });
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };
const at = '2026-09-10T12:00:00.000Z';

/** Document `id` titled `title`, where the person has `level`, plugins seeing it or not. */
function document(id: string, title: string, level: FolderLevel = 'delete', pluginsCanSee = true) {
  return {
    id,
    title,
    fileName: `${title}.txt`,
    description: '',
    mimeType: 'text/plain',
    sizeBytes: 5,
    versionNumber: 1,
    versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
    thumbnailUrl: null,
    thumbnailPending: false,
    level,
    limited: !pluginsCanSee,
    pluginsCanSee,
    createdAt: at,
    createdBy: sara,
    updatedAt: at,
    updatedBy: sara,
    tags: [],
    folder: null,
    values: [],
  } satisfies Document;
}

/** The documents listed. */
let items: Document[] = [];

/** A row-menu item `key` labelled `label` running a `kind` call `call`. */
const item = (
  key: string,
  label: string,
  kind: PluginButton['kind'] = 'change',
  extra: Partial<PluginButton> = {},
): PluginButton => ({ key, label, icon: 'tags', call: key, kind, confirm: null, ...extra });

/** Plugin `name`, shown as `displayName`, with `rowMenu` in each row's menu. */
const plugin = (name: string, displayName: string, rowMenu: PluginButton[]): PluginUI => ({
  name,
  displayName,
  version: '1.0.0',
  file: null,
  css: null,
  frame: null,
  toolbar: [],
  actions: [],
  sections: [],
  tabs: [],
  facts: [],
  listActions: [],
  rowMenu,
});

const autoTag = plugin('auto-tag', 'Auto-tag', [item('retag', 'Re-tag')]);

beforeEach(() => {
  api.plugins = [autoTag];
  api.answers = new Map();
  api.holding = undefined;
  api.calls = [];
  api.asked = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  fakeScreenWidth(false);
  window.history.replaceState(null, '', '/');
  Element.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The Documents list of `shown` (Invoice and Notes by default), for a Member, once plugins are read. */
async function showList(shown: Document[] = [document('d1', 'Invoice'), document('d2', 'Notes')]) {
  items = shown;
  const events = userEvent.setup();
  render(
    <DocumentList
      folders={[]}
      topDocumentCount={shown.length}
      firstPage={{ items: shown, nextCursor: null }}
      limits={limits}
      canEdit
      canDownload
      canCreateTags
      canDelete
      canManageFolders={false}
      canDeleteFolders={false}
      accessManager={undefined}
      canUpload={false}
      topLevel="delete"
    />,
  );
  await vi.waitFor(() => {
    expect(api.asked).toContain('GET /api/v1/plugin-ui');
  });
  return events;
}

const rowOf = (title: string) => screen.getByRole('row', { name: new RegExp(title) });

/** Opens the row menu of `title` by right-click: the menu. */
async function openMenu(title: string) {
  fireEvent.contextMenu(rowOf(title), { clientX: 40, clientY: 60 });
  return screen.findByRole('menu', { name: title });
}

const itemsOf = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map(({ textContent }) => textContent);

/** Each plugin group of `menu`: its heading and its items' labels. */
const groupsOf = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('group')
    .map((group) => ({
      heading: group.querySelector('[data-plugin-heading]')?.textContent,
      items: within(group)
        .getAllByRole('menuitem')
        .map(({ textContent }) => textContent),
    }));

describe('plugin items in the row menu', () => {
  it('sit in their own group between Move to folder… and Move to trash, A–Z by plugin, each under its name and icon', async () => {
    api.plugins = [
      plugin('words', 'Word count', [item('count', 'Count words', 'read')]),
      plugin('zz-tag', 'Auto-tag', [item('retag', 'Re-tag'), item('export', 'Export', 'read')]),
      plugin('aa-tag', 'Auto-tag', [item('export', 'Export', 'read')]),
    ];
    await showList();

    const menu = await openMenu('Invoice');

    expect(itemsOf(menu)).toEqual([
      'Open details',
      'Preview',
      'Download',
      'Copy link',
      'Tags…',
      'Move to folder…',
      'Export',
      'Re-tag',
      'Export',
      'Count words',
      'Move to trash',
    ]);
    const groups = within(menu).getAllByRole('group');
    expect(
      groups.map((group) => group.querySelector('[data-plugin-heading]')?.textContent),
    ).toEqual(['Auto-tag', 'Auto-tag', 'Word count']);
    for (const group of groups)
      expect(group.querySelector('[data-plugin-heading] svg')).not.toBeNull();
    expect(within(menu).getAllByRole('separator')).toHaveLength(4);
  });

  it('show no group when no plugin adds any', async () => {
    api.plugins = [];
    await showList();

    const menu = await openMenu('Invoice');

    expect(within(menu).queryAllByRole('group')).toHaveLength(0);
    expect(itemsOf(menu)).toHaveLength(7);
  });

  it('are left out without the level the call’s kind needs, and on rows plugins can’t see', async () => {
    api.plugins = [
      plugin('auto-tag', 'Auto-tag', [item('retag', 'Re-tag'), item('peek', 'Peek', 'read')]),
    ];
    await showList([
      document('d1', 'Invoice', 'view'),
      document('d2', 'Notes', 'edit'),
      document('d3', 'Secret', 'delete', false),
    ]);

    expect(groupsOf(await openMenu('Invoice'))).toEqual([{ heading: 'Auto-tag', items: ['Peek'] }]);
    await userEvent.keyboard('{Escape}');
    expect(groupsOf(await openMenu('Notes'))).toEqual([
      { heading: 'Auto-tag', items: ['Re-tag', 'Peek'] },
    ]);
    await userEvent.keyboard('{Escape}');
    expect(within(await openMenu('Secret')).queryAllByRole('group')).toHaveLength(0);
  });

  it('run their call on that row’s one document, show it running, then the toast, never touching the ticks', async () => {
    const held = Promise.withResolvers<undefined>();
    api.holding = held.promise.then(() => undefined);
    const answer = () => {
      held.resolve(undefined);
    };
    api.answers.set('auto-tag/retag', { status: 200, body: { answer: { message: 'Tagged PDF' } } });
    const events = await showList();
    await events.click(screen.getByRole('checkbox', { name: 'Select Notes' }));

    await events.click(within(await openMenu('Invoice')).getByRole('menuitem', { name: 'Re-tag' }));

    expect(await within(rowOf('Invoice')).findByText('Re-tag…')).toBeTruthy();
    expect(within(rowOf('Notes')).queryByText('Re-tag…')).toBeNull();
    answer();
    expect(await screen.findByText('Tagged PDF')).toBeTruthy();
    expect(api.calls).toEqual([{ path: 'auto-tag/retag', body: { documentId: 'd1' } }]);
    expect(within(rowOf('Invoice')).queryByText('Re-tag…')).toBeNull();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select Notes' }).checked).toBe(
      true,
    );
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Select Invoice' }).checked).toBe(
      false,
    );
    // A change call is followed by a read of that row.
    await vi.waitFor(() => {
      expect(api.asked).toContain('GET /api/v1/documents/d1');
    });
    expect(api.asked).not.toContain('GET /api/v1/documents/d2');
  });

  it('ask the item’s confirm question first', async () => {
    api.plugins = [
      plugin('auto-tag', 'Auto-tag', [
        item('retag', 'Re-tag', 'change', { confirm: 'Re-tag it?' }),
      ]),
    ];
    const events = await showList();

    await events.click(within(await openMenu('Invoice')).getByRole('menuitem', { name: 'Re-tag' }));
    const question = await screen.findByRole('alertdialog');
    expect(within(question).getByText('Re-tag it?')).toBeTruthy();
    expect(api.calls).toEqual([]);
    await events.click(within(question).getByRole('button', { name: 'Re-tag' }));

    expect(await screen.findByText('Done it')).toBeTruthy();
    expect(api.calls).toEqual([{ path: 'auto-tag/retag', body: { documentId: 'd1' } }]);
  });

  it('show a readable failure as the toast', async () => {
    api.answers.set('auto-tag/retag', { status: 503, body: {} });
    const events = await showList();

    await events.click(within(await openMenu('Invoice')).getByRole('menuitem', { name: 'Re-tag' }));

    expect(await screen.findByText('Auto-tag can’t answer right now, try again')).toBeTruthy();
  });

  it('of a plugin turned off meanwhile (409) leave the menu, with the note', async () => {
    api.plugins = [autoTag, plugin('words', 'Word count', [item('count', 'Count words', 'read')])];
    api.answers.set('auto-tag/retag', {
      status: 409,
      body: { code: 'plugin_off', detail: 'Auto-tag is off right now.' },
    });
    const events = await showList();

    await events.click(within(await openMenu('Invoice')).getByRole('menuitem', { name: 'Re-tag' }));

    expect(await screen.findByText('Auto-tag was turned off')).toBeTruthy();
    expect(groupsOf(await openMenu('Notes'))).toEqual([
      { heading: 'Word count', items: ['Count words'] },
    ]);
  });
});

describe('plugin items in the row menu at phone width', () => {
  it('show in the bottom sheet in the same groups, as large tap rows', async () => {
    fakeScreenWidth(true);
    api.plugins = [plugin('words', 'Word count', [item('count', 'Count words', 'read')]), autoTag];
    const events = await showList();

    await events.click(within(rowOf('Invoice')).getByRole('button', { name: 'More for Invoice' }));

    const sheet = await screen.findByRole('menu', { name: 'Invoice' });
    expect(sheet.dataset.sheet).toBe('true');
    expect(groupsOf(sheet)).toEqual([
      { heading: 'Auto-tag', items: ['Re-tag'] },
      { heading: 'Word count', items: ['Count words'] },
    ]);
    expect(within(sheet).getByRole('menuitem', { name: 'Re-tag' }).className).toContain('py-3');
  });
});
