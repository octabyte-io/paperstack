// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { showPage } from '@/testing/document-page';
import { button, janeMay, lease, pageApi, plugin, resetPageApi } from '@/testing/document-page-api';
import { fakeScreenWidth } from '@/testing/screen-width';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/documents/d1',
}));

vi.mock('@/lib/api/client', async () => ({
  createApiClient: (await import('@/testing/document-page-api')).fakePageClient,
}));

beforeEach(() => {
  resetPageApi();
  fakeScreenWidth(false);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  window.history.replaceState(null, '', '/documents/d1');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const header = () => within(screen.getByRole('banner'));

describe("the document page's header", () => {
  it('shows the title, its vN pill and who changed it last', () => {
    showPage();

    expect(header().getByRole('heading', { level: 1 }).textContent).toBe('Lease');
    expect(header().getByText('v3')).toBeDefined();
    expect(header().getByText(/^Edited .* by Ben Ortiz$/)).toBeDefined();
    expect(header().queryByText('Limited')).toBeNull();
  });

  // A browser names a heading from its content, where the title's button reads "Edit title", so
  // every document page's heading would be called "Edit title" unless it is named by the title
  // itself (jsdom's naming doesn't follow the browser here, so the name is checked where it is set).
  it('names its heading by the title, not by the title’s Edit title button', async () => {
    const events = showPage();
    const heading = () => header().getByRole('heading', { level: 1 });

    expect(heading().getAttribute('aria-label')).toBe('Lease');
    await events.click(header().getByRole('button', { name: 'Edit title' }));
    const box = header().getByRole('textbox', { name: 'Title' });
    await events.clear(box);
    await events.type(box, 'Lease 2026{Enter}');
    await waitFor(() => {
      expect(heading().getAttribute('aria-label')).toBe('Lease 2026');
    });
  });

  it('tags a limited document Limited', () => {
    showPage({ document: { ...lease, limited: true } });

    expect(header().getByText('Limited')).toBeDefined();
  });

  it('edits the title in place for someone who may edit', async () => {
    const events = showPage();

    await events.click(header().getByRole('button', { name: 'Edit title' }));
    const box = header().getByRole('textbox', { name: 'Title' });
    await events.clear(box);
    await events.type(box, 'Lease 2026{Enter}');

    await waitFor(() => {
      expect(header().getByRole('heading', { level: 1 }).textContent).toBe('Lease 2026');
    });
    expect(pageApi.asked).toContain('PATCH /api/v1/documents/d1');
  });

  it("copies the page's own address with Copy link", async () => {
    const events = showPage();

    await events.click(header().getByRole('button', { name: 'Copy link' }));

    expect(await navigator.clipboard.readText()).toBe(`${location.origin}/documents/d1`);
  });

  it('offers Download with the size, and Upload new version, to someone who may', () => {
    showPage();

    const download = header().getByRole('link', { name: 'Download Lease' });
    expect(download.textContent).toBe('Download · 4 KB');
    expect(header().getByRole('button', { name: 'Upload new version' })).toBeDefined();
  });

  it('offers neither Download nor Upload new version to someone who may only view', () => {
    showPage({ document: { ...lease, level: 'view' } });

    expect(header().queryByRole('link', { name: 'Download Lease' })).toBeNull();
    expect(header().queryByRole('button', { name: 'Upload new version' })).toBeNull();
  });

  it("holds the plugins' action items and Move to trash in the ⋯ menu", async () => {
    pageApi.plugins = [plugin('stamps', 'Stamps', { actions: [button('stamp', 'Stamp it')] })];
    const events = showPage();

    await events.click(header().getByRole('button', { name: 'More' }));
    const menu = within(await screen.findByRole('menu'));

    expect(await menu.findByRole('menuitem', { name: /Stamp it/ })).toBeDefined();
    expect(menu.getByRole('menuitem', { name: 'Move to trash' })).toBeDefined();
  });

  it('says the document is in the trash once moved there, and Undo brings the page back', async () => {
    pageApi.extra = (request) =>
      new URL(request.url).pathname === '/api/v1/trash/d1/restore'
        ? Promise.resolve(new Response(null, { status: 204 }))
        : undefined;
    const events = showPage();

    await events.click(header().getByRole('button', { name: 'More' }));
    await events.click(await screen.findByRole('menuitem', { name: 'Move to trash' }));

    expect(await screen.findByText('Lease is in the trash.')).toBeDefined();
    await events.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(screen.getByRole('banner')).toBeDefined();
    });
  });
});

describe("the document page's file", () => {
  it('draws the current file as the viewer does, on its own solid side', async () => {
    showPage();

    const file = screen.getByRole('region', { name: 'File' });
    expect(await within(file).findByText('Rent is due on the first.')).toBeDefined();
    expect(file.className).toContain('bg-surface-2');
  });

  it("shows the no-preview state for a file it can't draw", () => {
    showPage({ document: { ...lease, mimeType: 'application/zip', fileName: 'Lease.zip' } });

    const file = within(screen.getByRole('region', { name: 'File' }));
    expect(file.getByText('No preview yet')).toBeDefined();
  });
});

describe("the document page's Details tab", () => {
  it('opens first, with the description, folder, tags, fields and facts', async () => {
    pageApi.fields = [
      { id: 'f1', name: 'Invoice Number', type: 'text', documentCount: 0 },
      { id: 'f2', name: 'Vendor', type: 'text', documentCount: 0 },
    ];
    showPage();

    const details = within(screen.getByRole('tabpanel', { name: 'Details' }));
    expect(screen.getByRole('tab', { name: 'Details' }).getAttribute('aria-selected')).toBe('true');
    expect(details.getByText('The office lease')).toBeDefined();
    expect(details.getByText('Contracts')).toBeDefined();
    expect(details.getByRole('region', { name: 'Tags' })).toBeDefined();
    const fields = await details.findByRole('region', { name: 'Fields' });
    expect(within(fields).getAllByText('Add')).toHaveLength(2);
    expect(details.getByText('Lease.txt')).toBeDefined();
    expect(details.getByText('Sara Hill')).toBeDefined();
  });

  it("ends the facts with the plugins' fact lines", async () => {
    pageApi.plugins = [
      plugin('auto-tag', 'Auto-tag', {
        facts: [{ key: 'tagged', label: 'Auto-tagged', call: 'facts', kind: 'read' }],
      }),
    ];
    pageApi.calls.set('auto-tag/facts', () =>
      Promise.resolve(Response.json({ answer: {}, facts: { tagged: { value: 'Yes, 2 tags' } } })),
    );
    showPage();

    const details = within(screen.getByRole('tabpanel', { name: 'Details' }));
    expect(await details.findByText('Yes, 2 tags')).toBeDefined();
  });

  it('offers nothing to edit to someone who may only view', () => {
    showPage({ may: { ...janeMay, canEdit: false } });

    const details = within(screen.getByRole('tabpanel', { name: 'Details' }));
    expect(details.queryByRole('button', { name: 'Edit file name' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit title' })).toBeNull();
  });
});
