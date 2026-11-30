// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Document } from '@/document-list';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import { SearchResults } from './search-results';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/search',
}));

/** Version `number` of a result, a little text file. */
function version(number: number) {
  return {
    number,
    fileName: 'Lease contract.txt',
    mimeType: 'text/plain',
    sizeBytes: 15,
    sha256: String(number).repeat(64),
    changeNote: '',
    restoredFrom: null,
    createdAt: '2026-10-09T16:21:00.000Z',
    createdBy: { id: 'u2', name: 'Sara Hill', deactivated: false },
  };
}

/** The file addresses the fake api was asked for. */
const previews = vi.hoisted(() => [] as string[]);

/** The fake api: each document's file is a little text; any list asked for is empty. */
vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const { pathname } = new URL(request.url);
        // Moving to the trash and restoring from it are done.
        if (request.method !== 'GET') return Promise.resolve(new Response(null, { status: 204 }));
        if (pathname.endsWith('/preview')) {
          previews.push(pathname);
          return Promise.resolve(
            new Response('The file’s text', { headers: { 'content-type': 'text/plain' } }),
          );
        }
        const items = pathname.endsWith('/versions') ? [version(2), version(1)] : [];
        return Promise.resolve(Response.json({ items, nextCursor: null }));
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

function result(id: string, title: string): Document {
  return {
    id,
    title,
    fileName: `${title}.txt`,
    description: '',
    mimeType: 'text/plain',
    sizeBytes: 15,
    versionNumber: 2,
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
}

const lease = result('0190a1b2-c3d4-7e5f-8a9b-000000000101', 'Lease contract');
const notes = result('0190a1b2-c3d4-7e5f-8a9b-000000000102', 'Contract notes');

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  fakeScreenWidth(false);
  previews.length = 0;
  window.history.replaceState(null, '', '/search?q=contract');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The results for "contract", for someone who may download, opened from a link to `linked`. */
function showResults({
  linked,
  preview = false,
  version,
  canDownload = true,
  editor = false,
}: {
  linked?: Document | 'unavailable';
  preview?: boolean;
  version?: string;
  canDownload?: boolean;
  /** Whether the person may also edit and move documents to the trash. */
  editor?: boolean;
} = {}) {
  const events = userEvent.setup();
  render(
    <SearchResults
      words="contract"
      firstPage={{ items: [lease, notes], nextCursor: null, words: [] }}
      folders={[]}
      limits={{ maxSizeBytes: 1024 * 1024, allowedTypes: null }}
      topLevel="delete"
      canEdit={editor}
      canDownload={canDownload}
      canCreateTags={false}
      canDelete={editor}
      linked={linked}
      linkedPreview={preview}
      linkedVersion={version}
    />,
  );
  return events;
}

const resultOf = (title: string) => screen.getByRole('listitem', { name: new RegExp(title) });
const details = (title: string) => screen.getByRole('dialog', { name: `Details for ${title}` });
const noDetails = () => screen.queryByRole('dialog', { name: /^Details for/ });
const viewer = (title: string) => screen.getByRole('dialog', { name: `Preview of ${title}` });
const noViewer = () => screen.queryByRole('dialog', { name: /^Preview of/ });
const address = () => window.location.pathname + window.location.search;

describe('a result’s details panel', () => {
  it('opens on a result click, its address naming the document', async () => {
    const events = showResults();
    await events.click(within(resultOf('Lease contract')).getByTitle('Lease contract'));

    expect(details('Lease contract')).toBeDefined();
    expect(noViewer()).toBeNull();
    expect(address()).toBe(`/search?q=contract&document=${lease.id}`);
  });

  it('closes back to the search, the results still there', async () => {
    const events = showResults();
    await events.click(within(resultOf('Contract notes')).getByTitle('Contract notes'));
    await events.click(
      within(details('Contract notes')).getByRole('button', { name: 'Close details' }),
    );

    await waitFor(() => {
      expect(noDetails()).toBeNull();
    });
    expect(address()).toBe('/search?q=contract');
    expect(resultOf('Lease contract')).toBeDefined();
    expect(resultOf('Contract notes')).toBeDefined();
  });

  it('opens at once from a link to a result', () => {
    window.history.replaceState(null, '', `/search?q=contract&document=${notes.id}`);
    showResults({ linked: notes });

    expect(details('Contract notes')).toBeDefined();
  });

  it('says so, calmly, when the linked document isn’t available', async () => {
    window.history.replaceState(null, '', '/search?q=contract&document=gone');
    showResults({ linked: 'unavailable' });

    expect(
      screen.getByText("This document isn't available. It may have been deleted."),
    ).toBeDefined();
    expect(noDetails()).toBeNull();
    await waitFor(() => {
      expect(address()).toBe('/search?q=contract');
    });
  });
});

describe('a result’s details panel for an Editor', () => {
  it('offers Upload new version, as on the Documents page', async () => {
    const events = showResults({ editor: true });
    await events.click(within(resultOf('Lease contract')).getByTitle('Lease contract'));

    expect(
      within(details('Lease contract')).getByRole('button', { name: 'Upload new version' }),
    ).toBeDefined();
  });

  it('moves the result to the trash, and Undo puts it back in its place', async () => {
    const events = showResults({ editor: true });
    await events.click(within(resultOf('Lease contract')).getByTitle('Lease contract'));
    await events.click(
      within(details('Lease contract')).getByRole('button', { name: 'Move to trash' }),
    );
    await events.click(
      within(details('Lease contract')).getByRole('button', { name: 'Move to trash' }),
    );

    await waitFor(() => {
      expect(screen.queryByRole('listitem', { name: /Lease contract/ })).toBeNull();
    });
    expect(screen.getByText('Moved to trash')).toBeDefined();

    await events.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => {
      expect(resultOf('Lease contract')).toBeDefined();
    });
    const titles = screen
      .getAllByRole('listitem')
      .map((result) => result.getAttribute('data-document'));
    expect(titles.filter(Boolean)).toEqual([lease.id, notes.id]);
  });
});

describe('the viewer on the results', () => {
  it('opens from the result’s eye button, on top of the details link', async () => {
    const events = showResults();
    await events.click(
      within(resultOf('Lease contract')).getByRole('button', { name: 'Preview Lease contract' }),
    );

    expect(viewer('Lease contract')).toBeDefined();
    expect(address()).toBe(`/search?q=contract&document=${lease.id}&preview`);
  });

  it('opens at once from a preview link', () => {
    window.history.replaceState(null, '', `/search?q=contract&document=${lease.id}&preview`);
    showResults({ linked: lease, preview: true });

    expect(viewer('Lease contract')).toBeDefined();
  });

  it('opens on an older version from a preview link naming it', async () => {
    window.history.replaceState(null, '', `/search?q=contract&document=${lease.id}&preview=1`);
    showResults({ linked: lease, preview: true, version: '1' });

    expect(await within(viewer('Lease contract')).findByText(/Older version/)).toBeDefined();
    await waitFor(() => {
      expect(previews).toEqual([`/api/v1/documents/${lease.id}/versions/1/preview`]);
    });
  });

  it('is offered to someone who may not download, whose result has no download icon', () => {
    showResults({ canDownload: false });

    const result = within(resultOf('Lease contract'));
    expect(result.getByRole('button', { name: 'Preview Lease contract' })).toBeDefined();
    expect(result.queryByRole('link', { name: 'Download Lease contract' })).toBeNull();
  });
});
