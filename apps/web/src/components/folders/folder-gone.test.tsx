// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentFolderField } from '@/components/documents/document-folder-field';
import { useDocumentMove } from '@/components/documents/use-document-move';
import { useMoveFolder } from '@/components/folders/move-folder-dialog';
import { useNewFolder } from '@/components/folders/use-folder-dialogs';
import { useUpload } from '@/components/uploads/use-upload';
import type { Document } from '@/document-list';
import { type Folder, folderTree } from '@/folder-tree';
import { setRouterRefresh } from '@/lib/api/not-allowed';
import type { paths } from '@/lib/api/schema.gen';
import { limits } from '@/testing/upload-line';

// "HR" still shows on the page, but the api now answers it as missing: it was limited to other
// people (or deleted) while the page was open.

const page = vi.hoisted(() => ({ refreshed: 0, asked: [] as string[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: () => {
      page.refreshed += 1;
    },
    push: () => undefined,
    replace: () => undefined,
  }),
  usePathname: () => '/documents',
}));

const gone = { type: 'about:blank', title: 'Not Found', status: 404, code: 'folder_not_found' };

/** Whether a request aims at HR: in its address, or as the parent or folder its body names. */
async function aimsAtHr(request: Request): Promise<boolean> {
  if (request.url.includes('/hr')) return true;
  const body = request.method === 'GET' ? '' : await request.clone().text();
  return /"(parentId|folderId)":"hr"/.test(body);
}

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        page.asked.push(`${request.method} ${new URL(request.url).pathname}`);
        if (await aimsAtHr(request)) {
          return Response.json({ ...gone, detail: 'This folder does not exist.' }, { status: 404 });
        }
        return Response.json({ code: 'not_found', detail: '' }, { status: 404 });
      },
    }),
}));

// No Web Worker here: no fingerprint, so files go straight to sending.
vi.mock('@/components/uploads/check-file', () => ({
  fingerprintInWorker: () => ({ result: Promise.resolve(undefined), cancel: () => undefined }),
  findDuplicates: () => Promise.resolve([]),
}));

/** The browser's upload request, faked: where it was sent, and a way to answer it. */
class FakeRequest {
  static sent: FakeRequest[] = [];
  address = '';
  status = 0;
  responseText = '';
  upload = new EventTarget();
  private events = new EventTarget();

  open(_method: string, address: string) {
    this.address = address;
  }
  send() {
    FakeRequest.sent.push(this);
  }
  addEventListener(type: string, listener: () => void) {
    this.events.addEventListener(type, listener);
  }
  abort() {
    // Nothing more is reported.
  }
  getResponseHeader(): string | null {
    return null;
  }
  answer(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.events.dispatchEvent(new Event('load'));
  }
}

const folder = (id: string, name: string): Folder => ({
  id,
  parentId: null,
  name,
  limited: false,
  documentCount: 0,
  level: 'delete',
  createdAt: '2026-10-12T09:00:00.000Z',
  updatedAt: '2026-10-12T09:00:00.000Z',
});

const hr = folder('hr', 'HR');
const sales = folder('sales', 'Sales');
const reports = folder('reports', 'Reports');
const folders = [hr, sales, reports];

const jane = { id: 'u1', name: 'Jane Müller', deactivated: false };
const lease: Document = {
  id: 'd1',
  title: 'Lease',
  fileName: 'Lease.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 4096,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-09-10T12:00:00.000Z',
  createdBy: jane,
  updatedAt: '2026-09-10T12:00:00.000Z',
  updatedBy: jane,
  tags: [],
  folder: null,
  values: [],
};

beforeEach(() => {
  page.refreshed = 0;
  page.asked = [];
  FakeRequest.sent = [];
  vi.stubGlobal('XMLHttpRequest', FakeRequest);
  // jsdom has no layout: the pickers scroll their picked row into view.
  Element.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const notAvailable = "This folder isn't available any more.";

describe('a folder the page still shows that is no longer available', () => {
  it('says so in the New folder dialog and loads the tree again', async () => {
    const events = userEvent.setup();
    function NewFolder() {
      const dialog = useNewFolder();
      return (
        <>
          <button
            type="button"
            onClick={() => {
              dialog.start(hr);
            }}
          >
            New folder in HR
          </button>
          {dialog.dialog}
        </>
      );
    }
    render(<NewFolder />);

    await events.click(screen.getByRole('button', { name: 'New folder in HR' }));
    await events.type(screen.getByLabelText('Name'), '2026');
    await events.click(screen.getByRole('button', { name: 'Create' }));

    expect(await screen.findByText(notAvailable)).toBeTruthy();
    expect(page.refreshed).toBe(1);
  });

  it('says so in the Move to… dialog when a folder is moved into it, and loads the tree again', async () => {
    const events = userEvent.setup();
    function MoveReports() {
      const move = useMoveFolder(folders, false, 'delete');
      return (
        <>
          <button
            type="button"
            onClick={() => {
              move.start(reports);
            }}
          >
            Move Reports
          </button>
          {move.view}
        </>
      );
    }
    render(<MoveReports />);

    await events.click(screen.getByRole('button', { name: 'Move Reports' }));
    await events.click(screen.getByRole('treeitem', { name: /HR/ }));
    await events.click(screen.getByRole('button', { name: 'Move here' }));

    expect(await screen.findByText(notAvailable)).toBeTruthy();
    expect(page.refreshed).toBe(1);
  });

  it("says so under a document's Folder field when it is moved into it, and loads the tree again", async () => {
    const events = userEvent.setup();
    function LeaseFolder() {
      const { move, toast } = useDocumentMove({
        tree: folderTree(folders),
        placed: () => undefined,
        glow: () => undefined,
      });
      return (
        <>
          <DocumentFolderField
            document={lease}
            tree={folderTree(folders)}
            topLevel="delete"
            canMove
            seesEverything={false}
            move={(to) => move(lease, to)}
            folderMade={() => undefined}
          />
          {toast}
        </>
      );
    }
    render(<LeaseFolder />);

    await events.click(screen.getByRole('button', { name: /No folder/ }));
    await events.click(screen.getByRole('treeitem', { name: /HR/ }));

    expect(await screen.findByText(notAvailable)).toBeTruthy();
    expect(page.asked).toContain('PATCH /api/v1/documents/d1');
    expect(page.refreshed).toBe(1);
  });

  describe('uploads', () => {
    let refreshed = 0;
    beforeEach(() => {
      refreshed = 0;
      setRouterRefresh(() => {
        refreshed += 1;
      });
    });
    afterEach(() => {
      setRouterRefresh(undefined);
    });

    const files = (...names: string[]) => names.map((name) => new File(['pdf'], name));

    it('stops the files queued for it instead of sending them anywhere, and loads the tree again', async () => {
      const { result } = renderHook(() =>
        useUpload(
          () => undefined,
          () => undefined,
          () => undefined,
          false,
        ),
      );
      act(() => {
        result.current.add({ files: files('a.pdf', 'b.pdf'), folders: 0 }, limits, hr);
        result.current.add({ files: files('c.pdf', 'd.pdf'), folders: 0 }, limits, sales);
        result.current.add({ files: files('e.pdf'), folders: 0 }, limits, hr);
      });
      await waitFor(() => {
        expect(FakeRequest.sent).toHaveLength(3);
      });
      expect(FakeRequest.sent.map(({ address }) => address)).toEqual([
        '/api/v1/documents?folder=hr',
        '/api/v1/documents?folder=hr',
        '/api/v1/documents?folder=sales',
      ]);

      act(() => {
        FakeRequest.sent[0]?.answer(404, { ...gone, detail: 'This folder does not exist.' });
      });

      await waitFor(() => {
        expect(FakeRequest.sent).toHaveLength(4);
      });
      // Only Sales' waiting file goes; HR's waiting file stops, and nothing goes to the top.
      expect(FakeRequest.sent[3]?.address).toBe('/api/v1/documents?folder=sales');
      const line = result.current.line.files.map(({ file, state }) => `${file.name} ${state}`);
      expect(line).toEqual([
        'a.pdf failed',
        'b.pdf sending',
        'c.pdf sending',
        'd.pdf sending',
        'e.pdf failed',
      ]);
      for (const name of ['a.pdf', 'e.pdf']) {
        expect(result.current.line.files.find(({ file }) => file.name === name)).toMatchObject({
          message: "The folder 'HR' isn't available any more, so this file wasn't saved.",
          canRetry: false,
        });
      }
      expect(refreshed).toBe(1);
    });
  });
});
