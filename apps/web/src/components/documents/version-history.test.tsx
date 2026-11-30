// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DetailsTab, DocumentDetails } from '@/components/documents/document-details';
import type { Document } from '@/document-list';
import { folderTree } from '@/folder-tree';
import type { components, paths } from '@/lib/api/schema.gen';
import { fakeScreenWidth } from '@/testing/screen-width';

type Version = components['schemas']['Version'];

/**
 * The fake api: the document's history, newest first, answered `perPage` at a time with the
 * position of the next page as its cursor, and the cursors it was asked for. Any other list is empty.
 */
const api = vi.hoisted(() => ({
  versions: [] as Version[],
  perPage: 50,
  cursors: [] as (string | null)[],
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const url = new URL(request.url);
        if (url.pathname !== '/api/v1/documents/d1/versions')
          return Promise.resolve(Response.json({ items: [], nextCursor: null }));
        const cursor = url.searchParams.get('cursor');
        api.cursors.push(cursor);
        const from = Number(cursor ?? '0');
        const to = from + api.perPage;
        return Promise.resolve(
          Response.json({
            items: api.versions.slice(from, to),
            nextCursor: to < api.versions.length ? String(to) : null,
          }),
        );
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };
const ben = { id: 'u3', name: 'Ben Ortiz', deactivated: false };

const lease: Document = {
  id: 'd1',
  title: 'Lease',
  fileName: 'Lease.png',
  description: '',
  mimeType: 'image/png',
  sizeBytes: 4096,
  versionNumber: 3,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-09-10T12:00:00.000Z',
  createdBy: sara,
  updatedAt: '2026-10-12T12:00:00.000Z',
  updatedBy: ben,
  tags: [],
  folder: null,
  values: [],
};

const checksum = (digit: string) => digit.repeat(64);

/** Version `number` of the lease, saved on `createdAt` by `createdBy` with `changeNote`. */
function version(number: number, createdAt: string, changeNote = '', createdBy = sara): Version {
  return {
    number,
    fileName: number === 1 ? 'Lease.pdf' : 'Lease scan.png',
    mimeType: number === 1 ? 'application/pdf' : 'image/png',
    sizeBytes: 1024 * number,
    sha256: checksum(String(number)),
    changeNote,
    restoredFrom: null,
    createdAt,
    createdBy,
  };
}

/** The lease's three versions as the api lists them, newest first, over two months. */
const history = [
  version(3, '2026-10-12T12:00:00.000Z', 'Signed copy', ben),
  version(2, '2026-10-05T12:00:00.000Z', 'Fixed the rent'),
  version(1, '2026-09-10T12:00:00.000Z'),
];

beforeEach(() => {
  api.versions = history;
  api.perPage = 50;
  api.cursors = [];
  fakeScreenWidth(false);
});

afterEach(() => {
  cleanup();
});

/** Opens the details panel on the lease, on `tab` when given, for someone who may (or may not) download. */
function openPanel({
  canEdit = true,
  canDownload = true,
  tab,
  document = lease,
}: { canEdit?: boolean; canDownload?: boolean; tab?: DetailsTab; document?: Document } = {}) {
  const events = userEvent.setup();
  const panel = (shown: Document) => (
    <DocumentDetails
      document={shown}
      open
      onClose={() => undefined}
      canEdit={canEdit}
      canDownload={canDownload}
      canCreateTags={false}
      onSaved={() => undefined}
      tree={folderTree([])}
      topLevel="delete"
      onMove={() => Promise.resolve(undefined)}
      onFolderMade={() => undefined}
      {...(tab && { tab, onTabChange: () => undefined })}
      bottom={<button key={shown.id}>Move to trash</button>}
    />
  );
  const { rerender } = render(panel(document));
  return Object.assign(events, {
    /** Shows `other` in the open panel, as clicking another row does. */
    open: (other: Document) => {
      rerender(panel(other));
    },
  });
}

/** Opens the panel and switches to the Versions tab. */
async function openVersions(options?: Parameters<typeof openPanel>[0]) {
  const events = openPanel(options);
  await events.click(screen.getByRole('tab', { name: 'Versions' }));
  return events;
}

/** The history's entries, once they have come, each as its element. */
async function entries(): Promise<HTMLElement[]> {
  const timeline = await screen.findByRole('region', { name: 'Version history' });
  await within(timeline).findAllByRole('listitem');
  return within(timeline).getAllByRole('listitem');
}

/** The entry of version `number`. */
async function entry(number: number): Promise<HTMLElement> {
  const found = (await entries()).find((each) =>
    within(each).queryByText(`Version ${String(number)}`, { exact: true }),
  );
  if (!found) throw new Error(`No entry for version ${String(number)}`);
  return found;
}

describe("the details panel's Versions tab", () => {
  it('sits next to Details, which is open first', () => {
    openPanel();

    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Details', 'Versions']);
    expect(screen.getByRole('tab', { name: 'Details' })).toHaveProperty('ariaSelected', 'true');
    expect(screen.queryByRole('region', { name: 'Version history' })).toBeNull();
  });

  it('shows the history newest first, grouped by month', async () => {
    await openVersions();

    const shown = await entries();
    expect(shown.map((each) => within(each).getByText(/^Version \d+$/).textContent)).toEqual([
      'Version 3',
      'Version 2',
      'Version 1',
    ]);
    const months = screen.getAllByRole('heading', { level: 3 }).map((each) => each.textContent);
    expect(months).toEqual(['October 2026', 'September 2026']);
    const october = screen.getByRole('group', { name: 'October 2026' });
    expect(within(october).getAllByRole('listitem')).toHaveLength(2);
  });

  it('marks the current version only', async () => {
    await openVersions();

    expect(within(await entry(3)).getByText('Current')).toBeTruthy();
    expect(within(await entry(2)).queryByText('Current')).toBeNull();
    expect(within(await entry(1)).queryByText('Current')).toBeNull();
  });

  it("shows each entry's size, short checksum, who saved it, when and its Change note", async () => {
    await openVersions();

    const shown = await entry(3);
    expect(within(shown).getByText('3 KB')).toBeTruthy();
    expect(within(shown).getByText('33333333')).toBeTruthy();
    expect(within(shown).getByText('Ben Ortiz')).toBeTruthy();
    expect(within(shown).getByText('Signed copy')).toBeTruthy();
    const time = shown.querySelector('time');
    expect(time?.getAttribute('dateTime')).toBe('2026-10-12T12:00:00.000Z');
    expect(time?.textContent).not.toBe('');
  });

  it('leaves out the note line of a version without a Change note', async () => {
    await openVersions();

    const first = await entry(1);
    expect(first.querySelector('[data-change-note]')).toBeNull();
    expect((await entry(2)).querySelector('[data-change-note]')?.textContent).toBe(
      'Fixed the rent',
    );
  });

  it('copies the full checksum', async () => {
    const events = await openVersions();

    await events.click(within(await entry(2)).getByRole('button', { name: 'Copy checksum' }));

    expect(await navigator.clipboard.readText()).toBe(checksum('2'));
    expect(within(await entry(2)).getByRole('button', { name: 'Checksum copied' })).toBeTruthy();
  });

  it('downloads each version from its own address', async () => {
    await openVersions();

    const link = within(await entry(1)).getByRole('link', { name: 'Download version 1' });
    expect(link.getAttribute('href')).toBe('/api/v1/documents/d1/versions/1/download');
    expect(link.hasAttribute('download')).toBe(true);
  });

  it('offers no version downloads to someone without the download right', async () => {
    const events = openPanel({ canDownload: false });
    // The current version's Download goes too.
    expect(screen.queryByRole('link', { name: 'Download Lease' })).toBeNull();

    await events.click(screen.getByRole('tab', { name: 'Versions' }));

    for (const each of await entries()) expect(within(each).queryByRole('link')).toBeNull();
  });

  it('is there for a Viewer, who may not edit', async () => {
    await openVersions({ canEdit: false });

    expect(await entries()).toHaveLength(3);
  });

  it('loads more past the first 50 versions', async () => {
    api.versions = Array.from({ length: 53 }, (_, index) =>
      version(53 - index, '2026-10-12T12:00:00.000Z'),
    );
    const events = await openVersions();
    expect(await entries()).toHaveLength(50);

    await events.click(screen.getByRole('button', { name: 'Load more' }));

    await screen.findByText('Version 1', { exact: true });
    expect(await entries()).toHaveLength(53);
    expect(api.cursors).toEqual([null, '50']);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('loads more until it reaches the version a "Restored from" chip names, then jumps to it', async () => {
    const scrolledTo: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolledTo.push(this);
    };
    api.perPage = 2;
    api.versions = [
      { ...version(6, '2026-10-12T12:00:00.000Z'), restoredFrom: 1 },
      ...[5, 4, 3, 2, 1].map((number) => version(number, '2026-10-12T12:00:00.000Z')),
    ];
    const events = await openVersions({ document: { ...lease, versionNumber: 6 } });
    expect(await entries()).toHaveLength(2);

    await events.click(within(await entry(6)).getByRole('link', { name: 'Restored from v1' }));

    await screen.findByText('Version 1', { exact: true });
    const first = await entry(1);
    await vi.waitFor(() => {
      expect(scrolledTo).toEqual([first]);
    });
    expect(first.hasAttribute('data-highlighted')).toBe(true);
    expect(api.cursors).toEqual([null, '2', '4']);
  });

  it('shows the details of each document opened in turn once, after a look at Versions', async () => {
    const events = await openVersions();
    await entries();
    await events.click(screen.getByRole('tab', { name: 'Details' }));

    events.open({ ...lease, id: 'd2', title: 'Water bill' });

    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(['Water bill']);
  });

  it('opens on Versions when told to from outside the panel', async () => {
    openPanel({ tab: 'versions' });

    expect(screen.getByRole('tab', { name: 'Versions' })).toHaveProperty('ariaSelected', 'true');
    expect(await entries()).toHaveLength(3);
  });
});
