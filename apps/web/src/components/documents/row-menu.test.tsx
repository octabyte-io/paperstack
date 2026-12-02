// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import { UploadProvider } from '@/components/uploads/upload-provider';
import type { Document } from '@/document-list';
import type { Folder } from '@/folder-tree';
import type { FolderLevel } from '@/levels';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

/** The fake api: the calls it got that change something, and the people a move would take off. */
const api = vi.hoisted(() => ({
  changes: [] as { method: string; path: string; body?: unknown }[],
  losing: undefined as unknown[] | undefined,
  /** The addresses the page was sent to. */
  pushed: [] as string[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: () => undefined,
    push: (address: string) => api.pushed.push(address),
    replace: () => undefined,
  }),
  usePathname: () => '/',
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };
const at = '2026-09-10T12:00:00.000Z';
const urgent = { id: 't1', name: 'Urgent', color: 'red' as const };
const paid = { id: 't2', name: 'Paid', color: 'green' as const };

/** A document in Clients, where the person has `level`. */
function invoice(id: string, title: string, level: FolderLevel = 'delete'): Document {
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
    limited: false,
    pluginsCanSee: true,
    createdAt: at,
    createdBy: sara,
    updatedAt: at,
    updatedBy: sara,
    tags: [urgent],
    folder: { id: 'clients', name: 'Clients' },
    values: [],
  };
}

/** The documents listed, as the api keeps them. */
let listed: Document[] = [];

const losingRefusal = {
  status: 409,
  code: 'people_would_lose_access',
  title: 'Conflict',
  detail: "Some people with access won't be able to see it there.",
};

/** Answers one change: a bulk tag change, a move, a move to the trash or its Undo. */
async function answerChange(request: Request, path: string): Promise<Response> {
  const body: unknown = request.method === 'DELETE' ? undefined : await request.json();
  api.changes.push({ method: request.method, path, ...(body !== undefined && { body }) });
  if (path === '/api/v1/documents/tags') {
    const { documentIds, add = [] } = body as { documentIds: string[]; add?: string[] };
    const items = listed
      .filter(({ id }) => documentIds.includes(id))
      .map((each) => ({ ...each, tags: [...each.tags, ...(add.includes('t2') ? [paid] : [])] }));
    return Response.json({ items });
  }
  const id = /^\/api\/v1\/documents\/([\w-]+)$/.exec(path)?.[1];
  const document = listed.find((each) => each.id === id);
  if (request.method === 'DELETE') return new Response(null, { status: 204 });
  if (request.method === 'PATCH' && document) {
    const { folderId, trimAccess } = body as { folderId: string | null; trimAccess?: boolean };
    if (api.losing && !trimAccess)
      return Response.json({ ...losingRefusal, losingAccess: api.losing }, { status: 409 });
    const folder = folders.find((each) => each.id === folderId);
    return Response.json({ ...document, folder: folder && { id: folder.id, name: folder.name } });
  }
  return new Response(null, { status: 204 });
}

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const { pathname } = new URL(request.url);
        if (request.method !== 'GET') return answerChange(request, pathname);
        if (pathname === '/api/v1/tags')
          return Promise.resolve(Response.json({ items: [urgent, paid], nextCursor: null }));
        // The panel's own calls (the history, people) find nothing.
        return Promise.resolve(Response.json({ items: [], nextCursor: null }));
      },
    }),
}));

/** A folder of the organization where the person may do anything. */
function folder(id: string, name: string, limited = false): Folder {
  return {
    id,
    parentId: null,
    name,
    limited,
    documentCount: 2,
    createdAt: at,
    updatedAt: at,
    level: 'delete',
  };
}

const folders = [folder('clients', 'Clients'), folder('archive', 'Archive')];

/** What a Member may do. */
const member = {
  canEdit: true,
  canDownload: true,
  canCreateTags: true,
  canDelete: true,
  canUpload: true,
  canManageFolders: true,
  canDeleteFolders: false,
};
const viewer = {
  ...member,
  canEdit: false,
  canCreateTags: false,
  canDelete: false,
  canUpload: false,
  canManageFolders: false,
};

beforeEach(() => {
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
  api.changes = [];
  api.losing = undefined;
  api.pushed = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Clients' page listing `items` (Invoice A and Invoice B by default) for someone with `role`. */
function showList({
  role = member,
  items = [invoice('d1', 'Invoice A'), invoice('d2', 'Invoice B')],
}: { role?: typeof member; items?: Document[] } = {}) {
  listed = items;
  const events = userEvent.setup();
  render(
    <UploadProvider mayUpload={role.canUpload}>
      <DocumentList
        folders={folders}
        topDocumentCount={0}
        openFolderId="clients"
        firstPage={{ items, nextCursor: null }}
        limits={limits}
        {...role}
        accessManager={undefined}
        topLevel="delete"
      />
    </UploadProvider>,
  );
  return events;
}

const rowOf = (title: string) => screen.getByRole('row', { name: new RegExp(title) });
const menu = () => screen.queryByRole('menu');
const itemsOf = () =>
  within(screen.getByRole('menu'))
    .getAllByRole('menuitem')
    .map(({ textContent }) => textContent);

const allItems = [
  'Open details',
  'Preview',
  'Download',
  'Copy link',
  'Tags…',
  'Move to folder…',
  'Move to trash',
];

describe('the row menu opens', () => {
  it('on a right-click anywhere on the row, in place of the browser’s menu', async () => {
    showList();

    const shown = fireEvent.contextMenu(rowOf('Invoice A'), { clientX: 40, clientY: 60 });

    expect(shown).toBe(false);
    expect((await screen.findByRole('menu', { name: 'Invoice A' })).textContent).toBeTruthy();
  });

  it('on a right-click on one of the row’s tag pills', async () => {
    showList();

    fireEvent.contextMenu(within(rowOf('Invoice B')).getByRole('button', { name: /Urgent/ }));

    expect(await screen.findByRole('menu', { name: 'Invoice B' })).toBeTruthy();
  });

  it('not on a Shift+right-click, which keeps the browser’s menu', () => {
    showList();

    const shown = fireEvent.contextMenu(rowOf('Invoice A'), { shiftKey: true });

    expect(shown).toBe(true);
    expect(menu()).toBeNull();
  });

  it('from the row’s ⋯ button, after its eye and download icons', async () => {
    const events = showList();
    const row = within(rowOf('Invoice A'));

    const buttons = row.getAllByRole('button').filter((each) => each.title !== '');
    expect(buttons.map(({ title }) => title)).toEqual(['Preview', 'More']);
    await events.click(row.getByRole('button', { name: 'More for Invoice A' }));

    expect(await screen.findByRole('menu', { name: 'Invoice A' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['the Menu key', '{ContextMenu}'],
    ['Shift+F10', '{Shift>}{F10}{/Shift}'],
  ])('with %s on a focused row', async (_, keys) => {
    const events = showList();
    rowOf('Invoice B').focus();

    await events.keyboard(keys);

    expect(await screen.findByRole('menu', { name: 'Invoice B' })).toBeTruthy();
  });
});

describe('the row menu’s items', () => {
  it('come in groups, with Move to trash last and in red', async () => {
    showList();

    fireEvent.contextMenu(rowOf('Invoice A'));

    await screen.findByRole('menu');
    expect(itemsOf()).toEqual(allItems);
    expect(within(screen.getByRole('menu')).getAllByRole('separator')).toHaveLength(3);
    const trash = within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Move to trash' });
    expect(trash.className).toContain('text-danger');
  });

  it('leave out what a Viewer may not do', async () => {
    showList({ role: viewer });

    fireEvent.contextMenu(rowOf('Invoice A'));

    await screen.findByRole('menu');
    expect(itemsOf()).toEqual(['Open details', 'Preview', 'Download', 'Copy link']);
  });

  it('leave out what the document’s level doesn’t allow', async () => {
    showList({ items: [invoice('d1', 'Invoice A', 'view'), invoice('d2', 'Invoice B', 'edit')] });

    fireEvent.contextMenu(rowOf('Invoice A'));
    await screen.findByRole('menu');
    expect(itemsOf()).toEqual(['Open details', 'Preview', 'Copy link']);
    await userEvent.keyboard('{Escape}');

    fireEvent.contextMenu(rowOf('Invoice B'));
    await screen.findByRole('menu', { name: 'Invoice B' });
    expect(itemsOf()).toEqual(['Open details', 'Preview', 'Download', 'Copy link', 'Tags…']);
  });
});

/** Opens Invoice A's row menu by right-click and picks `item`. */
async function pickFromMenu(events: ReturnType<typeof userEvent.setup>, item: string) {
  fireEvent.contextMenu(rowOf('Invoice A'), { clientX: 40, clientY: 60 });
  const opened = await screen.findByRole('menu', { name: 'Invoice A' });
  await events.click(within(opened).getByRole('menuitem', { name: item }));
}

/** Ticks Invoice B, so the selection bar shows. */
async function tickInvoiceB(events: ReturnType<typeof userEvent.setup>) {
  await events.click(screen.getByRole('checkbox', { name: 'Select Invoice B' }));
}

const ticked = (title: string) =>
  screen.getByRole<HTMLInputElement>('checkbox', { name: `Select ${title}` }).checked;

describe('the row menu’s actions', () => {
  it('Tags… opens the tag picker for that one document and tags only it, leaving the ticks', async () => {
    const events = showList();
    await tickInvoiceB(events);

    await pickFromMenu(events, 'Tags…');
    const picker = await screen.findByRole('dialog', { name: 'Tags' });
    expect(within(picker).getByText(/put it on this document/)).toBeTruthy();
    await events.click(await within(picker).findByRole('checkbox', { name: 'Paid' }));

    expect(await screen.findByText('Added Paid to 1 document')).toBeTruthy();
    expect(api.changes).toEqual([
      {
        method: 'POST',
        path: '/api/v1/documents/tags',
        body: { documentIds: ['d1'], add: ['t2'] },
      },
    ]);
    expect(ticked('Invoice A')).toBe(false);
    expect(ticked('Invoice B')).toBe(true);
    expect(screen.getByText('1 selected')).toBeTruthy();
  });

  it('Move to folder… moves it the details panel’s way, with the limited-document warning and Undo', async () => {
    const priya = { id: 'u9', name: 'Priya', deactivated: false };
    api.losing = [{ id: 'd1', title: 'Invoice A', people: [priya] }];
    const events = showList({ items: [{ ...invoice('d1', 'Invoice A'), limited: true }] });

    await pickFromMenu(events, 'Move to folder…');
    const dialog = await screen.findByRole('dialog', { name: 'Move to folder…' });
    await events.click(within(dialog).getByRole('treeitem', { name: /^Archive/ }));
    const warning = await screen.findByRole('alertdialog', { name: 'Move anyway?' });
    expect(within(warning).getByText('Priya will lose access to Invoice A.')).toBeTruthy();
    await events.click(within(warning).getByRole('button', { name: /Move anyway/ }));

    const toast = await screen.findByText('Moved Invoice A to Archive');
    expect(toast.closest('[role="status"]')?.textContent).toContain('Undo');
    expect(api.changes.map(({ body }) => body)).toEqual([
      { folderId: 'archive' },
      { folderId: 'archive', trimAccess: true },
    ]);
  });

  it('Move to trash moves it at once, with no question, and offers Undo', async () => {
    const events = showList();
    await tickInvoiceB(events);

    await pickFromMenu(events, 'Move to trash');

    const toast = await screen.findByText('Moved to trash');
    expect(toast.closest('[role="status"]')?.textContent).toContain('Undo');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.changes).toEqual([{ method: 'DELETE', path: '/api/v1/documents/d1' }]);
    expect(screen.queryByRole('row', { name: /Invoice A/ })).toBeNull();
    expect(ticked('Invoice B')).toBe(true);
  });

  it('Open details opens that document’s page, leaving the ticks', async () => {
    const events = showList();
    await tickInvoiceB(events);

    await pickFromMenu(events, 'Open details');

    expect(api.pushed).toEqual(['/documents/d1']);
    expect(screen.queryByRole('dialog', { name: /Invoice A/ })).toBeNull();
    expect(ticked('Invoice A')).toBe(false);
    expect(ticked('Invoice B')).toBe(true);
  });

  it('Preview opens that document in the viewer', async () => {
    const events = showList();

    await pickFromMenu(events, 'Preview');

    expect(await screen.findByRole('dialog', { name: 'Preview of Invoice A' })).toBeTruthy();
  });

  it('Copy link copies the address of the document page, as the panel and the page do', async () => {
    const events = showList();
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          copied.push(text);
          return Promise.resolve();
        },
      },
    });

    await pickFromMenu(events, 'Copy link');

    expect(await screen.findByText('Link copied')).toBeTruthy();
    expect(copied).toEqual(['http://localhost:3000/documents/d1']);
  });
});

describe('the row menu at phone width', () => {
  it('opens from ⋯ as a bottom sheet with the document’s name on top', async () => {
    fakeScreenWidth(true);
    const events = showList();

    await events.click(
      within(rowOf('Invoice A')).getByRole('button', { name: 'More for Invoice A' }),
    );

    const sheet = await screen.findByRole('menu', { name: 'Invoice A' });
    expect(sheet.dataset.sheet).toBe('true');
    expect(sheet.firstElementChild?.textContent).toBe('Invoice A');
    expect(itemsOf()).toEqual(allItems);
  });
});
