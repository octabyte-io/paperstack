// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import { UploadProvider } from '@/components/uploads/upload-provider';
import type { Document } from '@/document-list';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

// The details panel is a quick look: the few things people check most, and Open details for the
// document page, which holds the rest.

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
        if (pathname === '/api/v1/fields')
          return Promise.resolve(
            Response.json({
              items: [
                { id: 'f1', name: 'Vendor', type: 'text', documentCount: 1 },
                { id: 'f2', name: 'Amount', type: 'number', documentCount: 0 },
              ],
              nextCursor: null,
            }),
          );
        return Promise.resolve(Response.json({ items: [], nextCursor: null }));
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };
const urgent = { id: 't1', name: 'Urgent', color: 'red' as const };

/** "Water bill", a 2 KB PDF in Clients with Vendor filled in and Amount empty. */
const bill: Document = {
  id: 'd1',
  title: 'Water bill',
  fileName: 'water-bill.pdf',
  description: 'Paid in October',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  versionNumber: 3,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: '/thumbnails/d1.webp',
  thumbnailPending: false,
  level: 'manage',
  limited: true,
  pluginsCanSee: true,
  createdAt: '2026-09-10T12:00:00.000Z',
  createdBy: sara,
  updatedAt: '2026-10-12T12:00:00.000Z',
  updatedBy: sara,
  tags: [urgent],
  folder: { id: 'clients', name: 'Clients' },
  values: [{ fieldId: 'f1', value: 'City Water' }],
};

const clients = {
  id: 'clients',
  parentId: null,
  name: 'Clients',
  limited: false,
  documentCount: 1,
  createdAt: '2026-09-01T10:00:00.000Z',
  updatedAt: '2026-09-01T10:00:00.000Z',
  level: 'manage' as const,
};

/** What the Owner may do. */
const owner = {
  canEdit: true,
  canDownload: true,
  canCreateTags: true,
  canDelete: true,
  canUpload: true,
  canManageFolders: true,
  canDeleteFolders: true,
  canManageAccess: true,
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
  window.history.replaceState(null, '', '/folders/clients');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Clients' list with the water bill, its panel open from a click beside its title. */
async function openQuickLook() {
  const events = userEvent.setup();
  render(
    <UploadProvider mayUpload>
      <DocumentList
        folders={[clients]}
        topDocumentCount={0}
        openFolderId="clients"
        firstPage={{ items: [bill], nextCursor: null }}
        limits={limits}
        {...owner}
        accessManager={undefined}
        topLevel="manage"
      />
    </UploadProvider>,
  );
  await events.click(within(screen.getByRole('row', { name: /Water bill/ })).getByText('PDF'));
  const panel = await screen.findByRole('dialog', { name: 'Details for Water bill' });
  return { events, panel: within(panel) };
}

describe('the details panel', () => {
  it('shows a large first-page thumbnail with a Preview button', async () => {
    const { panel } = await openQuickLook();

    const picture = panel.getByRole('figure', { name: 'First page' });
    expect(picture.querySelector('img')?.getAttribute('src')).toBe('/thumbnails/d1.webp');
    expect(within(picture).getByRole('button', { name: 'Preview' })).toBeTruthy();
  });

  it('shows the title with the Limited tag and who changed it last', async () => {
    const { panel } = await openQuickLook();

    expect(panel.getByRole('heading', { name: 'Water bill' })).toBeTruthy();
    expect(panel.getByText('Limited')).toBeTruthy();
    expect(panel.getByText(/^Edited .* by Sara Hill$/)).toBeTruthy();
  });

  it('offers Open details, a link to the document page, with a Download icon beside it', async () => {
    const { panel } = await openQuickLook();

    const open = panel.getByRole('link', { name: 'Open details' });
    expect(open.getAttribute('href')).toBe('/documents/d1');
    const download = panel.getByRole('link', { name: 'Download Water bill' });
    expect(download.hasAttribute('download')).toBe(true);
    expect(download.textContent).toBe('');
  });

  it('shows the folder, the tags it can change and only the fields filled in', async () => {
    const { panel } = await openQuickLook();

    const folder = panel.getByRole('region', { name: 'Folder' });
    expect(within(folder).getByRole('button', { name: /Clients/ })).toBeTruthy();
    const tags = panel.getByRole('region', { name: 'Tags' });
    expect(within(tags).getByText('Urgent')).toBeTruthy();
    expect(within(tags).getByRole('button', { name: 'Remove Urgent' })).toBeTruthy();
    const fields = await panel.findByRole('region', { name: 'Fields' });
    expect(
      within(fields)
        .getAllByRole('term')
        .map(({ textContent }) => textContent),
    ).toEqual(['Vendor']);
  });

  it('ends with a short facts card and a line pointing to the document page for the rest', async () => {
    const { panel } = await openQuickLook();

    const facts = panel
      .getAllByRole('term')
      .filter((term) => term.closest('[aria-label="Fields"]') === null)
      .map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent ?? ''}`);
    expect(facts).toEqual([
      'Type: PDF · 2 KB',
      expect.stringMatching(/^Uploaded by: .*Sara Hill$/),
      expect.stringMatching(/^Uploaded: \S/),
      'Access: Limited to chosen people',
    ]);
    const rest = panel.getByText(/the rest is on the/);
    expect(within(rest).getByRole('link', { name: 'document page' }).getAttribute('href')).toBe(
      '/documents/d1',
    );
  });

  it('has no tabs, access section, versions, description or Upload new version', async () => {
    const { panel } = await openQuickLook();
    await panel.findByRole('region', { name: 'Fields' });

    expect(panel.queryByRole('tablist')).toBeNull();
    expect(panel.queryByRole('region', { name: 'Who has access' })).toBeNull();
    expect(panel.queryByText(/Versions/)).toBeNull();
    expect(panel.queryByText('Paid in October')).toBeNull();
    expect(panel.queryByRole('button', { name: /Upload new version/ })).toBeNull();
    expect(panel.queryByRole('button', { name: 'Move to trash' })).toBeNull();
  });

  it('copies the document page’s address with Copy link', async () => {
    const { events, panel } = await openQuickLook();

    await events.click(panel.getByRole('button', { name: 'Copy link' }));

    expect(await navigator.clipboard.readText()).toBe(`${location.origin}/documents/d1`);
  });
});
