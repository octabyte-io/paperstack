// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import { ExportProvider } from '@/components/exports/export-provider';
import type { Document } from '@/document-list';
import type { Export, ExportPreview } from '@/export-view';
import type { FolderLevel } from '@/levels';
import type { paths } from '@/lib/api/schema.gen';
import type { PersonLooking } from '@/signed-in';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

/** The fake api: what a preview and a start answer, and the bodies they were sent. */
const api = vi.hoisted(() => ({
  previewed: [] as unknown[],
  started: [] as unknown[],
  preview: null as ExportPreview | null,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/',
}));

const preview: ExportPreview = {
  documentCount: 1,
  leftOutCount: 1,
  roughSizeBytes: { all: 2_000_000, current: 1_000_000 },
  refusal: null,
  emailsWhenDone: false,
};

const waiting: Export = {
  id: 'e1',
  state: 'waiting',
  origin: 'web',
  scope: 'selection',
  scopeName: 'Selection',
  folderId: null,
  versions: 'all',
  documentCount: 1,
  leftOutCount: 1,
  documentsDone: 0,
  bytesWritten: 0,
  fileName: null,
  sizeBytes: null,
  problem: null,
  asOf: null,
  createdAt: '2026-11-04T09:12:00.000Z',
  readyAt: null,
  keepUntil: null,
  finishedAt: null,
};

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const { pathname } = new URL(request.url);
        if (pathname === '/api/v1/exports/preview') {
          api.previewed.push(await request.json());
          return Response.json(api.preview);
        }
        if (pathname === '/api/v1/exports' && request.method === 'POST') {
          api.started.push(await request.json());
          return Response.json(waiting, { status: 202 });
        }
        if (pathname === '/api/v1/exports/e1') return Response.json(waiting);
        if (pathname === '/api/v1/plugin-ui') return Response.json({ plugins: [] });
        return Response.json({ items: [], nextCursor: null });
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };
const at = '2026-09-10T12:00:00.000Z';

/** Document `id` titled `title`, where the person has `level`. */
function document(id: string, title: string, level: FolderLevel): Document {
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
    tags: [],
    folder: null,
    values: [],
  };
}

const viewer: PersonLooking = { id: 'u2', name: 'Sara Hill', role: 'viewer', can: [] };

beforeEach(() => {
  api.previewed = [];
  api.started = [];
  api.preview = preview;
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

/** The Documents list of `items` for a Viewer, who may download but not edit, under exports. */
function showList(items: Document[], mayExport = true) {
  const events = userEvent.setup();
  render(
    <ExportProvider mayExport={mayExport}>
      <DocumentList
        folders={[]}
        topDocumentCount={items.length}
        firstPage={{ items, nextCursor: null }}
        limits={limits}
        canEdit={false}
        canDownload
        canCreateTags={false}
        canDelete={false}
        canManageFolders={false}
        canDeleteFolders={false}
        accessManager={undefined}
        canUpload={false}
        topLevel="download"
        person={viewer}
      />
    </ExportProvider>,
  );
  return events;
}

const invoice = document('d1', 'Invoice', 'download');
const notes = document('d2', 'Notes', 'view');

describe('exporting a selection', () => {
  it('opens the Export dialog for the ticked documents, with their preview, and starts a selection export', async () => {
    const events = showList([invoice, notes]);
    await events.click(screen.getByRole('checkbox', { name: 'Select Invoice' }));
    await events.click(screen.getByRole('checkbox', { name: 'Select Notes' }));

    // Always enabled, even with a View-only document among them: the dialog says it is left out.
    const bar = within(screen.getByRole('toolbar', { name: 'Selected documents' }));
    await events.click(bar.getByRole('button', { name: 'Export' }));

    const dialog = within(await screen.findByRole('dialog', { name: 'Export' }));
    expect(dialog.getByText('2 selected documents')).toBeDefined();
    expect(await dialog.findByText('document goes in')).toBeDefined();
    expect(api.previewed).toEqual([{ scope: 'selection', documentIds: ['d1', 'd2'] }]);

    await events.click(dialog.getByRole('button', { name: 'Start export' }));

    expect(await screen.findByRole('region', { name: 'Export' })).toBeDefined();
    expect(api.started).toEqual([
      { scope: 'selection', documentIds: ['d1', 'd2'], versions: 'all' },
    ]);
  });

  it('gives boxes and Export even when every listed document is View-only, and the dialog says nothing goes in', async () => {
    const nothing =
      'Nothing to export: you may only view these documents, and export needs Download.';
    api.preview = {
      ...preview,
      documentCount: 0,
      refusal: { code: 'nothing_to_export' as const, detail: nothing },
    };
    const events = showList([notes]);
    await events.click(screen.getByRole('checkbox', { name: 'Select Notes' }));

    const bar = within(screen.getByRole('toolbar', { name: 'Selected documents' }));
    await events.click(bar.getByRole('button', { name: 'Export' }));

    const dialog = within(await screen.findByRole('dialog', { name: 'Export' }));
    expect(await dialog.findByText(nothing)).toBeDefined();
    expect(dialog.getByRole('button', { name: 'Start export' })).toHaveProperty('disabled', true);
  });

  it('gives no boxes or Export to someone who may not export', () => {
    showList([invoice], false);

    expect(screen.queryByRole('checkbox', { name: 'Select Invoice' })).toBeNull();
  });
});
