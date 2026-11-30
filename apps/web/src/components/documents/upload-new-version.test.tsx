// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import { UploadProvider } from '@/components/uploads/upload-provider';
import type { Document } from '@/document-list';
import type { paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/documents',
}));

// The panel's own calls (the history, people, tags) find nothing.
vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: () => Promise.resolve(Response.json({ items: [], nextCursor: null })),
    }),
}));

/** The browser's upload request, faked: what was sent where, and a way to answer it. */
class FakeRequest {
  static sent: FakeRequest[] = [];
  address = '';
  body: FormData | undefined;
  status = 0;
  responseText = '';
  aborted = false;
  upload = new EventTarget();
  private events = new EventTarget();

  open(_method: string, address: string) {
    this.address = address;
  }
  send(body: FormData) {
    this.body = body;
    FakeRequest.sent.push(this);
  }
  addEventListener(type: string, listener: () => void) {
    this.events.addEventListener(type, listener);
  }
  abort() {
    this.aborted = true;
  }
  getResponseHeader(): string | null {
    return null;
  }
  /** The api answers `status` with `body`. */
  answer(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.events.dispatchEvent(new Event('load'));
  }
}

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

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
  createdBy: sara,
  updatedAt: '2026-09-10T12:00:00.000Z',
  updatedBy: sara,
  tags: [],
  folder: null,
  values: [],
};

/** The lease once its scan is saved as version 2. */
const leaseV2: Document = {
  ...lease,
  fileName: 'Lease.png',
  mimeType: 'image/png',
  sizeBytes: 8192,
  versionNumber: 2,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  updatedAt: '2026-10-12T12:00:00.000Z',
};

const scan = new File(['scan'], 'Lease scan.png', { type: 'image/png' });

beforeEach(() => {
  FakeRequest.sent = [];
  vi.stubGlobal('XMLHttpRequest', FakeRequest);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  fakeScreenWidth(true);
  window.history.replaceState(null, '', '/documents');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * The Documents list with the lease's panel open, for someone who may (or may not) edit, among the
 * signed-in pages' uploads.
 */
function showLease({ canEdit = true } = {}) {
  const events = userEvent.setup();
  render(
    <UploadProvider mayUpload>
      <DocumentList
        folders={[]}
        topDocumentCount={1}
        firstPage={{ items: [lease], nextCursor: null }}
        limits={limits}
        canEdit={canEdit}
        canDownload
        canCreateTags={false}
        canDelete={false}
        canManageFolders={false}
        canDeleteFolders={false}
        accessManager={undefined}
        canUpload
        topLevel="delete"
        linked={lease}
      />
    </UploadProvider>,
  );
  return events;
}

const panel = () => screen.getByRole('dialog', { name: 'Details for Lease' });
const leaseRow = () => screen.getByRole('row', { name: /Lease/ });

const popUp = () => screen.getByRole('dialog', { name: 'Upload new version' });

/** Starts uploading the scan as a new version with `note`; the api has not answered yet. */
async function startScan(events: ReturnType<typeof showLease>, note: string) {
  await events.click(within(panel()).getByRole('button', { name: 'Upload new version' }));
  await events.type(within(popUp()).getByLabelText('What changed? (optional)'), note);
  await events.upload(within(popUp()).getByLabelText('File for the new version'), scan);
  await events.click(within(popUp()).getByRole('button', { name: 'Upload' }));
  const request = FakeRequest.sent[0];
  if (!request) throw new Error('Nothing was sent');
  return request;
}

/**
 * Uploads the scan as a new version with `note`, and lets the api save it as version 2 (answering
 * `reply`).
 */
async function uploadScan(events: ReturnType<typeof showLease>, note: string, reply = leaseV2) {
  const request = await startScan(events, note);
  act(() => {
    request.answer(201, reply);
  });
  return request;
}

/** The pop-up's × (its footer has a Close button too). */
const closeX = () => within(popUp()).getAllByRole('button', { name: 'Close' })[0] as HTMLElement;

describe('the Upload new version button', () => {
  it('is not there at all for someone who may not edit', () => {
    showLease({ canEdit: false });
    expect(within(panel()).queryByRole('button', { name: 'Upload new version' })).toBeNull();
  });

  it('is in the panel header for someone who may edit', () => {
    showLease();
    expect(within(panel()).getByRole('button', { name: 'Upload new version' })).toHaveProperty(
      'title',
      'Upload new version',
    );
  });
});

describe('uploading a new version', () => {
  it('sends the Change note before the file, to the document', async () => {
    const request = await uploadScan(showLease(), 'Signed copy');
    expect(request.address).toBe('/api/v1/documents/d1/versions');
    expect([...(request.body?.keys() ?? [])]).toEqual(['changeNote', 'file']);
    expect(request.body?.get('changeNote')).toBe('Signed copy');
  });

  it('closes the pop-up and shows the version toast', async () => {
    await uploadScan(showLease(), 'Signed copy');
    expect(await screen.findByRole('status')).toHaveProperty(
      'textContent',
      expect.stringContaining('Version 2 uploaded'),
    );
    expect(screen.queryByRole('dialog', { name: 'Upload new version' })).toBeNull();
  });

  it('shows the new file name and type on the row and panel at once', async () => {
    await uploadScan(showLease(), 'Signed copy');
    expect(await within(panel()).findByText('Lease.png')).toBeDefined();
    // Its type follows the new file: a "PNG image", no longer a "PDF".
    expect(within(leaseRow()).getAllByRole('cell')[1]?.textContent).toBe('PNG image');
    expect(within(panel()).getByText('PNG image')).toBeDefined();
    expect(within(leaseRow()).getByText('v2')).toBeDefined();
  });

  it("opens the panel's Versions tab from the toast's History", async () => {
    const events = showLease();
    await uploadScan(events, 'Signed copy');
    await events.click(await screen.findByRole('button', { name: 'History' }));
    expect(within(panel()).getByRole('tab', { name: 'Versions' })).toHaveProperty(
      'ariaSelected',
      'true',
    );
  });
});

describe('when the picked file already exists', () => {
  /** The api's duplicate check names `duplicateOf` for the scan's fingerprint. */
  function checkFinds(duplicateOf: unknown[]) {
    vi.stubGlobal(
      'Worker',
      class {
        private events = new EventTarget();
        addEventListener(type: string, listener: (event: Event) => void) {
          this.events.addEventListener(type, listener);
        }
        postMessage() {
          queueMicrotask(() => {
            this.events.dispatchEvent(new MessageEvent('message', { data: 'a'.repeat(64) }));
          });
        }
        terminate() {}
      },
    );
    vi.stubGlobal('fetch', (address: string) =>
      Promise.resolve(
        address === `/api/v1/uploads/duplicates?sha256=${'a'.repeat(64)}`
          ? Response.json({ duplicateOf })
          : Response.json({ items: [], nextCursor: null }),
      ),
    );
  }

  const v1 = {
    documentId: 'd1',
    title: 'Lease',
    versionNumber: 1,
    versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
    isCurrentVersion: true,
    inTrash: false,
  };

  it('stops the same file as the current version, offering only another file', async () => {
    checkFinds([v1]);
    const events = showLease();
    await events.click(within(panel()).getByRole('button', { name: 'Upload new version' }));
    await events.upload(within(popUp()).getByLabelText('File for the new version'), scan);

    const warning = await within(popUp()).findByRole('alert');
    expect(warning.textContent).toContain(
      'This file is the same as the current version (v1), so nothing would change.',
    );
    expect(within(warning).getByRole('button', { name: 'Choose another file' })).toBeDefined();
    expect(within(warning).queryByRole('button', { name: 'Upload anyway' })).toBeNull();
    expect(within(popUp()).getByRole('button', { name: 'Upload' })).toHaveProperty(
      'ariaDisabled',
      'true',
    );
    await events.click(within(warning).getByRole('button', { name: 'Cancel' }));
    expect(within(popUp()).queryByRole('alert')).toBeNull();
  });

  it("names the reply's match in the saved message when the check couldn't run", async () => {
    await uploadScan(showLease(), 'Signed copy', {
      ...leaseV2,
      duplicateOf: [{ ...v1, isCurrentVersion: false }],
    } as Document);

    const saved = await screen.findByRole('status');
    expect(saved.textContent).toContain('Saved as v2. Same file as v1.');
    expect(within(saved).getByRole('link', { name: 'v1' })).toHaveProperty(
      'href',
      expect.stringContaining('document=d1'),
    );
  });
});

describe('closing the pop-up while the new version is sending', () => {
  it('hands the upload to the upload panel, sending nothing twice', async () => {
    const events = showLease();
    const request = await startScan(events, 'Signed copy');
    await events.click(closeX());

    expect(screen.queryByRole('dialog', { name: 'Upload new version' })).toBeNull();
    const uploads = screen.getByRole('region', { name: 'Uploads' });
    await events.click(within(uploads).getByRole('button', { name: 'Show the upload list' }));
    expect(within(uploads).getByText('Lease scan.png')).toBeDefined();
    expect(request.aborted).toBe(false);
    expect(FakeRequest.sent).toHaveLength(1);
  });

  it('shows the version toast and the new file once it finishes', async () => {
    const events = showLease();
    const request = await startScan(events, 'Signed copy');
    await events.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Upload new version' })).toBeNull();
    act(() => {
      request.answer(201, leaseV2);
    });

    expect((await screen.findByRole('status')).textContent).toContain('Version 2 uploaded');
    expect(within(leaseRow()).getByText('v2')).toBeDefined();
    expect(within(panel()).getByText('Lease.png')).toBeDefined();
    await events.click(screen.getByRole('button', { name: 'History' }));
    expect(within(panel()).getByRole('tab', { name: 'Versions' })).toHaveProperty(
      'ariaSelected',
      'true',
    );
  });

  it('still stops on Cancel in the pop-up, before it becomes a version', async () => {
    const events = showLease();
    const request = await startScan(events, 'Signed copy');
    await events.click(within(popUp()).getByRole('button', { name: 'Cancel' }));
    await events.keyboard('{Escape}');

    expect(request.aborted).toBe(true);
    expect(screen.queryByRole('region', { name: 'Uploads' })).toBeNull();
    expect(FakeRequest.sent).toHaveLength(1);
  });
});
