// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import type { Document } from '@/document-list';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

/** The fake api's second page of the list, answered once asked for with cursor `c2`. */
const api = vi.hoisted(() => ({ secondPage: [] as unknown[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/',
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const url = new URL(request.url);
        if (url.pathname.endsWith('/preview'))
          return Promise.resolve(
            new Response('Notes', { headers: { 'content-type': 'text/plain' } }),
          );
        const items = url.searchParams.get('cursor') === 'c2' ? api.secondPage : [];
        return Promise.resolve(Response.json({ items, nextCursor: null }));
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

/** A text document of the list. */
function document(id: string, title: string) {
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
    level: 'delete',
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
}

const first = document('d1', 'January notes');
const second = document('d2', 'February notes');
const third = document('d3', 'March notes');

beforeEach(() => {
  api.secondPage = [third];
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

/**
 * The Documents list showing the first two documents, with "Show more" for the third, opened from
 * a link to the first one's older `version` preview when given.
 */
function showList(version?: string) {
  const events = userEvent.setup();
  render(
    <DocumentList
      linked={version === undefined ? undefined : { ...first, versionNumber: 2 }}
      linkedPreview={version !== undefined}
      linkedVersion={version}
      folders={[]}
      topDocumentCount={3}
      firstPage={{ items: [first, second], nextCursor: 'c2' }}
      limits={limits}
      canEdit
      canDownload
      canCreateTags={false}
      canDelete={false}
      canManageFolders={false}
      canDeleteFolders={false}
      accessManager={undefined}
      canUpload
      topLevel="delete"
    />,
  );
  return events;
}

const viewer = (title: string) => screen.getByRole('dialog', { name: `Preview of ${title}` });
const address = () => window.location.pathname + window.location.search;

describe('stepping through the list in the viewer', () => {
  it('goes to the next document on →, loading more at the end of the loaded rows', async () => {
    const events = showList();
    const row = screen.getByRole('row', { name: /January notes/ });
    await events.click(within(row).getByRole('button', { name: 'Preview January notes' }));
    const previous = within(viewer('January notes')).getByRole('button', {
      name: 'Previous document',
    });
    expect(previous).toHaveProperty('disabled', true);
    expect(previous.title).toBe('Previous document (←)');
    expect(previous.getAttribute('aria-keyshortcuts')).toBe('ArrowLeft');

    await events.keyboard('{ArrowRight}');
    expect(viewer('February notes')).toBeDefined();
    expect(address()).toBe('/?document=d2&preview');

    await events.keyboard('{ArrowRight}');
    await waitFor(() => {
      expect(viewer('March notes')).toBeDefined();
    });
    expect(address()).toBe('/?document=d3&preview');
    const next = within(viewer('March notes')).getByRole('button', { name: 'Next document' });
    expect(next).toHaveProperty('disabled', true);
    expect(next.title).toBe('Next document (→)');

    // One Back leaves the preview, on the details of the document it ended on.
    await events.keyboard('{Escape}');
    await waitFor(() => {
      expect(address()).toBe('/?document=d3');
    });
    expect(screen.getByRole('dialog', { name: 'Details for March notes' })).toBeDefined();
  });

  it('opens the next document at its current version when stepping from an older one', async () => {
    window.history.replaceState(null, '', '/?document=d1&preview=1');
    const events = showList('1');
    expect(viewer('January notes')).toBeDefined();

    await events.click(
      within(viewer('January notes')).getByRole('button', { name: 'Next document' }),
    );
    expect(address()).toBe('/?document=d2&preview');
    expect(within(viewer('February notes')).queryByText(/Older version|Version not found/)).toBe(
      null,
    );
  });
});
