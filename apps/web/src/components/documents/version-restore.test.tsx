// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentList } from '@/components/documents/document-list';
import type { Document } from '@/document-list';
import type { components, paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';
import { limits } from '@/testing/upload-line';

type Version = components['schemas']['Version'];

/**
 * The fake api: the lease as it reads now (none: not found), its history, newest first, and the
 * restores asked for (the version numbers), each waiting for the test to answer it. Any other list
 * is empty.
 */
const api = vi.hoisted(() => ({
  lease: null as Document | null,
  versions: [] as Version[],
  restores: [] as number[],
  waiting: [] as ((answer: Response) => void)[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const { pathname } = new URL(request.url);
        const restore = /^\/api\/v1\/documents\/d1\/versions\/(\d+)\/restore$/.exec(pathname);
        if (request.method === 'POST' && restore) {
          api.restores.push(Number(restore[1]));
          return new Promise<Response>((resolve) => {
            api.waiting.push(resolve);
          });
        }
        if (pathname === '/api/v1/documents/d1')
          return Promise.resolve(
            api.lease === null
              ? Response.json({ code: 'document_not_found', detail: 'Not found.' }, { status: 404 })
              : Response.json(api.lease),
          );
        const items = pathname === '/api/v1/documents/d1/versions' ? api.versions : [];
        return Promise.resolve(Response.json({ items, nextCursor: null }));
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

/** Version `number` of the lease, `kb` KB big, restored from `restoredFrom` when it was. */
function version(number: number, kb: number, restoredFrom: number | null = null): Version {
  return {
    number,
    fileName: 'Lease.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1024 * kb,
    sha256: String(number).repeat(64),
    changeNote: '',
    restoredFrom,
    createdAt: `2026-10-0${String(number)}T12:00:00.000Z`,
    createdBy: sara,
  };
}

/** The lease at version `number`, `kb` KB big. */
function leaseAt(number: number, kb: number): Document {
  return {
    id: 'd1',
    title: 'Lease',
    fileName: 'Lease.pdf',
    description: '',
    mimeType: 'application/pdf',
    sizeBytes: 1024 * kb,
    versionNumber: number,
    versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
    thumbnailUrl: null,
    thumbnailPending: false,
    level: 'delete',
    limited: false,
    pluginsCanSee: true,
    createdAt: '2026-10-01T12:00:00.000Z',
    createdBy: sara,
    updatedAt: `2026-10-0${String(number)}T12:00:00.000Z`,
    updatedBy: sara,
    tags: [],
    folder: null,
    values: [],
  };
}

/** The lease's three versions (1, 2 and 3 KB), newest first. */
const history = [version(3, 3), version(2, 2), version(1, 1)];

const scrolledTo: Element[] = [];

beforeEach(() => {
  api.lease = null;
  api.versions = history;
  api.restores = [];
  api.waiting = [];
  scrolledTo.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this);
  };
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  fakeScreenWidth(false);
  window.history.replaceState(null, '', '/documents');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The Documents list with the lease (at v3) open on its Versions tab, for an Editor or a Viewer. */
async function showVersions({ canEdit = true } = {}) {
  const events = userEvent.setup();
  const lease = leaseAt(3, 3);
  render(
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
    />,
  );
  await events.click(screen.getByRole('tab', { name: 'Versions' }));
  await entry(1);
  return events;
}

const panel = () => screen.getByRole('dialog', { name: 'Details for Lease' });
const leaseRow = () => screen.getByRole('row', { name: /Lease/ });
const uploadButton = () => within(panel()).getByRole('button', { name: 'Upload new version' });

/** The entry of version `number`, once the history shows it. */
async function entry(number: number): Promise<HTMLElement> {
  const name = `Version ${String(number)}`;
  const label = await screen.findByText(name, { exact: true });
  const found = label.closest('li');
  if (!found) throw new Error(`No entry for ${name}`);
  return found;
}

/** The Restore button of version `number`'s entry. */
const restoreButton = async (number: number) =>
  within(await entry(number)).getByRole('button', { name: /^Restor/ });

/** Answers the oldest waiting restore with `status` and `body`. */
async function answer(status: number, body: unknown) {
  const reply = api.waiting.shift();
  if (!reply) throw new Error('No restore is waiting');
  await act(async () => {
    reply(
      new Response(JSON.stringify(body), {
        status,
        headers: {
          'content-type': status < 300 ? 'application/json' : 'application/problem+json',
        },
      }),
    );
    await Promise.resolve();
  });
}

/** Lets the api save the restore of `from` as version `as`, with the history to match. */
async function restoredAs(from: number, as: number) {
  const restored = version(as, from, from);
  api.versions = [restored, ...api.versions];
  await answer(201, { ...leaseAt(as, from), duplicateOf: [] });
}

/** Restores version `number` from its entry. */
async function restore(events: Awaited<ReturnType<typeof showVersions>>, number: number) {
  await events.click(await restoreButton(number));
}

describe('the Restore button', () => {
  it('is on every older version, never on the newest', async () => {
    await showVersions();

    expect(within(await entry(3)).queryByRole('button', { name: /^Restor/ })).toBeNull();
    expect((await restoreButton(2)).textContent).toBe('Restore');
    expect((await restoreButton(1)).textContent).toBe('Restore');
  });

  it('is not there for a Viewer, who still sees the history and its downloads', async () => {
    await showVersions({ canEdit: false });

    expect(within(panel()).queryByRole('button', { name: /^Restor/ })).toBeNull();
    expect(within(await entry(1)).getByRole('link', { name: 'Download version 1' })).toBeDefined();
  });

  it('restores at once, with no box asking first', async () => {
    const events = await showVersions();

    await restore(events, 1);

    expect(api.restores).toEqual([1]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('while a restore runs', () => {
  it('spins with "Restoring…" and greys out the other Restores and Upload new version', async () => {
    const events = await showVersions();

    await restore(events, 1);

    const running = await restoreButton(1);
    expect(running.textContent).toBe('Restoring…');
    expect(running.querySelector('.animate-spin')).not.toBeNull();
    expect(running).toHaveProperty('disabled', true);
    expect(await restoreButton(2)).toHaveProperty('disabled', true);
    expect(uploadButton()).toHaveProperty('disabled', true);
  });

  it('gives the buttons back once it worked', async () => {
    const events = await showVersions();
    await restore(events, 1);

    await restoredAs(1, 4);

    await entry(4);
    expect(await restoreButton(3)).toHaveProperty('disabled', false);
    expect(await restoreButton(1)).toHaveProperty('disabled', false);
    expect(uploadButton()).toHaveProperty('disabled', false);
  });

  it('gives the buttons back once it failed', async () => {
    const events = await showVersions();
    await restore(events, 1);

    await answer(500, { code: 'internal_error', detail: 'Something went wrong.' });

    expect((await restoreButton(1)).textContent).toBe('Restore');
    expect(await restoreButton(1)).toHaveProperty('disabled', false);
    expect(await restoreButton(2)).toHaveProperty('disabled', false);
    expect(uploadButton()).toHaveProperty('disabled', false);
  });
});

describe('a restore that worked', () => {
  it('puts the new version on top, Current, restored from the old one', async () => {
    const events = await showVersions();
    await restore(events, 1);

    await restoredAs(1, 4);

    const top = await entry(4);
    const timeline = screen.getByRole('region', { name: 'Version history' });
    expect(within(timeline).getAllByRole('listitem')[0]).toBe(top);
    expect(within(top).getByText('Current')).toBeDefined();
    expect(within(top).getByRole('link', { name: 'Restored from v1' })).toBeDefined();
    expect(within(await entry(3)).queryByText('Current')).toBeNull();
    expect(within(await entry(3)).queryByRole('link', { name: /Restored from/ })).toBeNull();
  });

  it('jumps to the old version, highlighted, from the "Restored from" chip', async () => {
    const events = await showVersions();
    await restore(events, 1);
    await restoredAs(1, 4);

    await events.click(within(await entry(4)).getByRole('link', { name: 'Restored from v1' }));

    const first = await entry(1);
    expect(scrolledTo).toEqual([first]);
    expect(first.hasAttribute('data-highlighted')).toBe(true);
    expect((await entry(4)).hasAttribute('data-highlighted')).toBe(false);
  });

  it('says so in a toast, whose Undo restores the version newest before it', async () => {
    const events = await showVersions();
    await restore(events, 1);
    await restoredAs(1, 4);
    expect((await screen.findByRole('status')).textContent).toContain('v1 restored as v4');

    await events.click(screen.getByRole('button', { name: 'Undo' }));
    await restoredAs(3, 5);

    expect(api.restores).toEqual([1, 3]);
    expect((await screen.findByRole('status')).textContent).toContain('v3 restored as v5');
    expect(within(await entry(5)).getByRole('link', { name: 'Restored from v3' })).toBeDefined();
  });

  it('undoes to the version that was newest when Restore was clicked, not the one before the new', async () => {
    const events = await showVersions();
    await restore(events, 1);
    // A teammate's version 4 came in meanwhile, so this restore became version 5.
    api.versions = [version(4, 9), ...api.versions];
    await restoredAs(1, 5);

    await events.click(await screen.findByRole('button', { name: 'Undo' }));

    expect(api.restores).toEqual([1, 3]);
  });

  it("shows the new size on the document's row", async () => {
    const events = await showVersions();
    expect(within(leaseRow()).getByText('3 KB')).toBeDefined();
    await restore(events, 1);

    await restoredAs(1, 4);

    expect(within(leaseRow()).getByText('1 KB')).toBeDefined();
    expect(within(leaseRow()).queryByText(/Restored from/)).toBeNull();
  });
});

describe('a restore that failed', () => {
  it('says nothing was changed in a red toast, whose Try again restores again', async () => {
    const events = await showVersions();
    await restore(events, 1);

    await answer(500, { code: 'internal_error', detail: 'Something went wrong.' });

    const toast = await screen.findByRole('alert');
    expect(toast.textContent).toContain("v1 couldn't be restored. Nothing was changed.");
    await events.click(within(toast).getByRole('button', { name: 'Try again' }));
    expect(api.restores).toEqual([1, 1]);
    expect((await restoreButton(1)).textContent).toBe('Restoring…');
  });

  it("uses the same toast, with the api's words, when storage is full", async () => {
    const events = await showVersions();
    await restore(events, 1);

    await answer(507, {
      code: 'storage_full',
      detail: 'The server is out of storage space. Nothing was saved.',
    });

    const toast = await screen.findByRole('alert');
    expect(toast.textContent).toContain(
      "v1 couldn't be restored. The server is out of storage space. Nothing was saved.",
    );
    expect(within(toast).getByRole('button', { name: 'Try again' })).toBeDefined();
  });

  it('uses the same toast when the document went to the trash meanwhile', async () => {
    const events = await showVersions();
    await restore(events, 1);

    await answer(404, {
      code: 'document_not_found',
      detail: 'This document does not exist or you cannot see it.',
    });

    const toast = await screen.findByRole('alert');
    expect(toast.textContent).toContain(
      "v1 couldn't be restored. This document does not exist or you cannot see it.",
    );
  });

  it('loads the history again when the version became the newest meanwhile', async () => {
    const events = await showVersions();
    await restore(events, 2);
    // A teammate restored version 2 a moment before, so it is now newest.
    api.versions = [version(4, 2, 2), ...api.versions];

    await answer(409, {
      code: 'version_is_current',
      detail: 'This version is already the current one.',
    });

    const top = await entry(4);
    expect(within(top).getByText('Current')).toBeDefined();
    expect(within(top).queryByRole('button', { name: /^Restor/ })).toBeNull();
    expect(await restoreButton(3)).toHaveProperty('disabled', false);
  });

  it("shows the document's newest version on its row when the version became the newest meanwhile", async () => {
    const events = await showVersions();
    await restore(events, 2);
    // A teammate restored version 2 (2 KB) a moment before, so it is now newest.
    api.versions = [version(4, 2, 2), ...api.versions];
    api.lease = leaseAt(4, 2);

    await answer(409, {
      code: 'version_is_current',
      detail: 'This version is already the current one.',
    });

    expect(await within(leaseRow()).findByText('2 KB')).toBeDefined();
    expect(within(await entry(4)).getByText('Current')).toBeDefined();
  });
});
