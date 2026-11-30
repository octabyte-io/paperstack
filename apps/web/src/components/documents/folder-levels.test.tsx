// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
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

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/',
}));

// The panel's own calls (the history, people, tags) find nothing.
vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: () => Promise.resolve(Response.json({ items: [], nextCursor: null })),
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };
const at = '2026-09-10T12:00:00.000Z';

/** A folder of the organization where the person has `level`. */
function folder(id: string, name: string, parentId: string | null, level: FolderLevel): Folder {
  return {
    id,
    parentId,
    name,
    limited: false,
    documentCount: 1,
    createdAt: at,
    updatedAt: at,
    level,
  };
}

/** An invoice in Clients, where the person has `level`. */
function invoice(level: FolderLevel): Document {
  return {
    id: 'd1',
    title: 'Invoice',
    fileName: 'Invoice.txt',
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
    folder: { id: 'clients', name: 'Clients' },
    values: [],
  };
}

const member = {
  canEdit: true,
  canDownload: true,
  canCreateTags: true,
  canDelete: true,
  canUpload: true,
  canManageFolders: true,
  canDeleteFolders: false,
};
const admin = { ...member, canDeleteFolders: true };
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
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * The page of Clients (or the top, with `top`), where the person's role is `role` and their level
 * is `level` in Clients and its subfolder Acme, and `topLevel` at the top.
 */
function showClients({
  role = member,
  level,
  topLevel = 'delete',
  top = false,
}: {
  role?: typeof member;
  level: FolderLevel;
  topLevel?: FolderLevel;
  top?: boolean;
}) {
  const events = userEvent.setup();
  const folders = [
    folder('clients', 'Clients', null, level),
    folder('acme', 'Acme', 'clients', level),
  ];
  render(
    <UploadProvider mayUpload={role.canUpload}>
      <DocumentList
        folders={folders}
        topDocumentCount={0}
        openFolderId={top ? undefined : 'clients'}
        firstPage={{ items: top ? [] : [invoice(level)], nextCursor: null }}
        limits={limits}
        {...role}
        accessManager={undefined}
        topLevel={topLevel}
      />
    </UploadProvider>,
  );
  return events;
}

const notice = () => screen.queryByText(/^You can .* in Clients\./);
const row = (name: RegExp) => within(screen.getByRole('row', { name }));

describe('a folder page at View', () => {
  it('shows no Upload, New, folder menus or Download, and says why', () => {
    showClients({ role: admin, level: 'view', topLevel: 'view' });

    expect(screen.queryByRole('button', { name: 'Upload to Clients' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions for Clients' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions for Acme' })).toBeNull();
    expect(row(/Invoice/).queryByRole('link', { name: 'Download Invoice' })).toBeNull();
    expect(notice()?.textContent).toBe(
      "You can view in Clients. You can't download, upload, edit or delete here. Ask someone who manages this folder for more.",
    );
  });

  it('shows no selection boxes, since no bulk action could apply', () => {
    showClients({ level: 'view' });

    expect(screen.queryByRole('checkbox', { name: 'Select Invoice' })).toBeNull();
  });

  it('still offers Rename beside the title when the place it sits in gives Edit', async () => {
    const events = showClients({ role: admin, level: 'view', topLevel: 'edit' });

    await events.click(screen.getByRole('button', { name: 'More actions for Clients' }));

    const items = await screen.findAllByRole('menuitem');
    expect(items.map(({ textContent }) => textContent)).toEqual(['Rename']);
    expect(screen.queryByRole('button', { name: 'More actions for Acme' })).toBeNull();
  });

  it('still previews', async () => {
    const events = showClients({ level: 'view' });

    await events.click(row(/Invoice/).getByRole('button', { name: 'Preview Invoice' }));

    expect(screen.getByRole('dialog', { name: 'Preview of Invoice' })).toBeDefined();
  });
});

describe('a folder page at levels between', () => {
  it('offers Upload at Upload, but no New folder or folder menus', () => {
    showClients({ level: 'upload' });

    expect(screen.getByRole('button', { name: 'Upload to Clients' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'More actions for Acme' })).toBeNull();
    expect(notice()?.textContent).toBe(
      "You can upload in Clients. You can't edit or delete here. Ask someone who manages this folder for more.",
    );
  });

  it('offers a Member everything at Delete, with no notice', () => {
    showClients({ level: 'delete' });

    expect(screen.getByRole('button', { name: 'Upload to Clients' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'More actions for Acme' })).toBeDefined();
    expect(row(/Invoice/).getByRole('link', { name: 'Download Invoice' })).toBeDefined();
    expect(notice()).toBeNull();
  });

  it('tells no Viewer at Download about what only their role stops', () => {
    showClients({ role: viewer, level: 'download' });

    expect(row(/Invoice/).getByRole('link', { name: 'Download Invoice' })).toBeDefined();
    expect(notice()).toBeNull();
  });
});

describe('the top, where the top level decides', () => {
  it('offers no Upload or New folder at View', () => {
    showClients({ level: 'delete', topLevel: 'view', top: true });

    expect(screen.queryByRole('button', { name: 'Upload to Documents' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New' })).toBeNull();
    // A top folder is renamed with Edit at the top.
    expect(screen.queryByRole('button', { name: 'More actions for Clients' })).not.toBeNull();
  });

  it('offers Upload at Upload, and New folder from Edit', () => {
    showClients({ level: 'delete', topLevel: 'upload', top: true });
    expect(screen.getByRole('button', { name: 'Upload to Documents' })).toBeDefined();
    cleanup();

    showClients({ level: 'delete', topLevel: 'edit', top: true });
    expect(screen.getByRole('button', { name: 'Upload to Documents' })).toBeDefined();
    expect(screen.getAllByRole('button', { name: /New/ }).length).toBeGreaterThan(0);
  });
});

describe('the bulk bar, where each selected document must allow the action', () => {
  /**
   * Clients' page listing one invoice per level of `levels`, every one selected, then an unselected
   * one at `alsoListed` when given.
   */
  async function selectAll(levels: FolderLevel[], alsoListed?: FolderLevel) {
    const events = userEvent.setup();
    const listed = alsoListed ? [...levels, alsoListed] : levels;
    const items = listed.map((level, index) => ({
      ...invoice(level),
      id: `d${String(index)}`,
      title: `Invoice ${String(index + 1)}`,
    }));
    render(
      <UploadProvider mayUpload>
        <DocumentList
          folders={[folder('clients', 'Clients', null, 'delete')]}
          topDocumentCount={0}
          openFolderId="clients"
          firstPage={{ items, nextCursor: null }}
          limits={limits}
          {...member}
          accessManager={undefined}
          topLevel="delete"
        />
      </UploadProvider>,
    );
    for (const { title } of items.slice(0, levels.length))
      await events.click(screen.getByRole('checkbox', { name: `Select ${title}` }));
    return within(screen.getByRole('toolbar', { name: 'Selected documents' }));
  }

  it('offers Tags when every one allows editing', async () => {
    const bar = await selectAll(['edit', 'delete']);

    expect(bar.getByRole('button', { name: /Tags/ }).getAttribute('aria-disabled')).toBeNull();
    expect(bar.queryByText(/You can't/)).toBeNull();
  });

  it('shows Tags disabled, saying how many it can’t edit, when only some allow it', async () => {
    const bar = await selectAll(['view', 'edit', 'upload']);

    const tags = bar.getByRole('button', { name: /Tags/ });
    expect(tags.getAttribute('aria-disabled')).toBe('true');
    const note = bar.getByText("You can't edit 2 of the selected documents");
    expect(tags.getAttribute('aria-describedby')).toBe(note.id);
  });

  it('hides Tags when none allows it', async () => {
    const bar = await selectAll(['view', 'download'], 'edit');

    expect(bar.queryByRole('button', { name: /Tags/ })).toBeNull();
    expect(bar.getByText('2 selected')).toBeDefined();
  });
});
