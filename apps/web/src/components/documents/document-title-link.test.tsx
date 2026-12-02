// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import { SearchResults } from '@/components/search/search-results';
import { UploadProvider } from '@/components/uploads/upload-provider';
import type { Document } from '@/document-list';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

// A document's title, in the documents list and in search results, is a link to its document
// page; anywhere else on its row opens the details panel.

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/',
}));

/** The fake api: every list it is asked for is empty. */
vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: () => Promise.resolve(Response.json({ items: [], nextCursor: null })),
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

/** "Lease contract", a text file at the top. */
const lease: Document = {
  id: 'd1',
  title: 'Lease contract',
  fileName: 'Lease contract.txt',
  description: '',
  mimeType: 'text/plain',
  sizeBytes: 15,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: sara,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: null,
  values: [],
};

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
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The documents list with the lease at the top. */
function showList() {
  const events = userEvent.setup();
  render(
    <UploadProvider mayUpload>
      <DocumentList
        folders={[]}
        topDocumentCount={1}
        openFolderId={undefined}
        firstPage={{ items: [lease], nextCursor: null }}
        limits={limits}
        {...member}
        accessManager={undefined}
        topLevel="delete"
      />
    </UploadProvider>,
  );
  return { events, row: within(screen.getByRole('row', { name: /Lease contract/ })) };
}

/** The search results for "lease", the lease among them. */
function showResults() {
  const events = userEvent.setup();
  render(
    <SearchResults
      words="lease"
      firstPage={{ items: [lease], nextCursor: null, words: [] }}
      folders={[]}
      limits={limits}
      topLevel="delete"
      canEdit
      canDownload
      canCreateTags={false}
      canDelete
    />,
  );
  return {
    events,
    row: within(screen.getByRole('listitem', { name: /Lease contract/ })),
  };
}

/** A spot on the row away from its title, buttons and links: the uploader's name. */
const beside = (row: ReturnType<typeof showList>['row']) =>
  row.getAllByText(/Sara Hill/)[0] as HTMLElement;

const details = () => screen.queryByRole('dialog', { name: 'Details for Lease contract' });
const viewer = () => screen.queryByRole('dialog', { name: 'Preview of Lease contract' });

describe.each([
  ['the documents list', showList],
  ['search results', showResults],
])('a document’s title in %s', (_, show) => {
  it('is a link to its document page', () => {
    const { row } = show();

    expect(row.getByRole('link', { name: 'Lease contract' }).getAttribute('href')).toBe(
      '/documents/d1',
    );
  });

  it('opens the page in a new tab on a Ctrl/Cmd-click, opening no panel', () => {
    const { row } = show();
    const link = row.getByRole('link', { name: 'Lease contract' });

    // Not cancelled: the browser opens the link in a new tab.
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(fireEvent.click(link, { metaKey: true })).toBe(true);
    expect(details()).toBeNull();
  });

  it('opens the page in a new tab on a middle-click, opening no panel', () => {
    const { row } = show();
    const link = row.getByRole('link', { name: 'Lease contract' });

    expect(fireEvent.mouseDown(link, { button: 1 })).toBe(true);
    expect(fireEvent(link, new MouseEvent('auxclick', { button: 1, bubbles: true }))).toBe(true);
    expect(details()).toBeNull();
  });

  it('opens the page on a click, without opening the panel', async () => {
    const { events, row } = show();

    await events.click(row.getByRole('link', { name: 'Lease contract' }));

    expect(details()).toBeNull();
  });

  it('leaves a click elsewhere on the row opening the panel', async () => {
    const { events, row } = show();

    await events.click(beside(row));

    expect(await screen.findByRole('dialog', { name: 'Details for Lease contract' })).toBeTruthy();
  });

  it('leaves a double-click elsewhere on the row opening the viewer', async () => {
    const { events, row } = show();

    await events.dblClick(beside(row));

    expect(await screen.findByRole('dialog', { name: 'Preview of Lease contract' })).toBeTruthy();
  });

  it('opens no viewer on a double-click', async () => {
    const { events, row } = show();

    await events.dblClick(row.getByRole('link', { name: 'Lease contract' }));

    expect(viewer()).toBeNull();
  });
});
