// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessOnDocument } from '@/document-access';
import type { components } from '@/lib/api/schema.gen';
import { showPage } from '@/testing/document-page';
import { janeMay, lease, pageApi, plugin, resetPageApi } from '@/testing/document-page-api';
import { fakeScreenWidth } from '@/testing/screen-width';

type Version = components['schemas']['Version'];

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/documents/d1',
}));

vi.mock('@/lib/api/client', async () => ({
  createApiClient: (await import('@/testing/document-page-api')).fakePageClient,
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };
const ali = { id: 'u4', name: 'Ali Khan', deactivated: false };

/** Version `number` of the lease, saved on `createdAt`. */
const version = (number: number, createdAt: string): Version => ({
  number,
  fileName: 'Lease.txt',
  mimeType: 'text/plain',
  sizeBytes: 1024 * number,
  sha256: String(number).repeat(64),
  changeNote: '',
  restoredFrom: null,
  createdAt,
  createdBy: sara,
});

const history = [
  version(3, '2026-10-12T12:00:00.000Z'),
  version(2, '2026-10-05T12:00:00.000Z'),
  version(1, '2026-09-10T12:00:00.000Z'),
];

/** Who has access to the lease: it follows Contracts, which Ali and Sara see. */
const followsContracts: AccessOnDocument = {
  limited: false,
  people: [],
  folder: {
    id: 'f-contracts',
    name: 'Contracts',
    people: [
      { user: ali, maxLevel: 'edit', limitedBy: 'folder' },
      { user: sara, maxLevel: 'manage', limitedBy: 'folder' },
    ],
    ownerAndAdmins: 1,
  },
};

/** The restores the page asked for, by version number. */
let restores: number[];

beforeEach(() => {
  resetPageApi();
  restores = [];
  pageApi.extra = (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/v1/documents/d1/versions')
      return Promise.resolve(Response.json({ items: history, nextCursor: null }));
    if (pathname === '/api/v1/documents/d1/versions/1/preview')
      return Promise.resolve(
        new Response('Rent was lower then.', { headers: { 'content-type': 'text/plain' } }),
      );
    const restore = /^\/api\/v1\/documents\/d1\/versions\/(\d+)\/restore$/.exec(pathname);
    if (restore) {
      restores.push(Number(restore[1]));
      return Promise.resolve(
        Response.json({ ...lease, versionNumber: 4, duplicateOf: [] }, { status: 201 }),
      );
    }
    if (pathname === '/api/v1/documents/d1/access')
      return Promise.resolve(Response.json(followsContracts));
    if (pathname === '/api/v1/documents/d1/access/limited') {
      // Once limited, the api no longer shows Jane the document.
      pageApi.document = undefined;
      return Promise.resolve(Response.json({ ...followsContracts, limited: true }));
    }
    return undefined;
  };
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

const tabNames = () =>
  within(screen.getByRole('tablist', { name: 'Show' }))
    .getAllByRole('tab')
    .map((tab) => tab.textContent);

/** The entry of version `number`, once the history shows it. */
async function entry(number: number): Promise<HTMLElement> {
  const label = await screen.findByText(`Version ${String(number)}`, { exact: true });
  const found = label.closest('li');
  if (!found) throw new Error(`No entry for version ${String(number)}`);
  return found;
}

describe("the document page's tabs", () => {
  it('are Details, Access and Versions, with Details open first', () => {
    showPage();

    expect(tabNames()).toEqual(['Details', 'Access', 'Versions']);
    expect(screen.getByRole('tab', { name: 'Details' }).getAttribute('aria-selected')).toBe('true');
  });

  it('sit under the file, which comes first, as phones show them', () => {
    showPage();

    const file = screen.getByRole('region', { name: 'File' });
    const tabs = screen.getByRole('tablist', { name: 'Show' });
    expect(file.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("the document page's Access tab", () => {
  it('shows who has access to someone with Manage access, who may change it', async () => {
    const events = showPage();

    await events.click(screen.getByRole('tab', { name: 'Access' }));
    const access = within(screen.getByRole('region', { name: 'Who has access' }));

    expect(await access.findByText('Follows folder Contracts')).toBeDefined();
    expect(access.getByRole('button', { name: /Limit to chosen people/ })).toBeDefined();
  });

  it('only tells someone without Manage access how it is shared', async () => {
    const events = showPage({ may: { ...janeMay, canManageAccess: false } });

    await events.click(screen.getByRole('tab', { name: 'Access' }));
    const access = within(screen.getByRole('region', { name: 'Who has access' }));

    expect(access.queryByRole('button', { name: /Limit to chosen people/ })).toBeNull();
    expect(pageApi.asked).not.toContain('GET /api/v1/documents/d1/access');
  });

  it('leaves the page with a notice once a change means the person can’t see it any more', async () => {
    const events = showPage();
    await events.click(screen.getByRole('tab', { name: 'Access' }));
    const access = within(screen.getByRole('region', { name: 'Who has access' }));

    await events.click(await access.findByRole('button', { name: /Limit to chosen people/ }));
    await events.click(access.getByRole('button', { name: 'Limit' }));

    expect(await screen.findByText("You can't see Lease any more.")).toBeDefined();
    expect(screen.queryByRole('tablist', { name: 'Show' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Go to Documents' })).toBeDefined();
  });
});

describe("the document page's Versions tab", () => {
  it('shows the version history, with downloads and Restore on older versions', async () => {
    const events = showPage();

    await events.click(screen.getByRole('tab', { name: 'Versions' }));

    expect(within(await entry(3)).getByText('Current')).toBeDefined();
    expect(within(await entry(1)).getByRole('link', { name: 'Download version 1' })).toBeDefined();
    expect(within(await entry(1)).getByRole('button', { name: /^Restore/ })).toBeDefined();
  });

  it('restores an older version, and the header shows the new one', async () => {
    const events = showPage();
    await events.click(screen.getByRole('tab', { name: 'Versions' }));

    await events.click(within(await entry(1)).getByRole('button', { name: /^Restore/ }));

    expect(restores).toEqual([1]);
    await waitFor(() => {
      expect(within(screen.getByRole('banner')).getByText('v4')).toBeDefined();
    });
  });

  it('previews an older version on the file side, and goes back to the current one', async () => {
    const events = showPage();
    await events.click(screen.getByRole('tab', { name: 'Versions' }));

    await events.click(within(await entry(1)).getByRole('button', { name: /Preview/ }));
    const file = within(screen.getByRole('region', { name: 'File' }));

    expect(await file.findByText('Rent was lower then.')).toBeDefined();
    await events.click(file.getByRole('button', { name: 'Show the current version' }));
    expect(await file.findByText('Rent is due on the first.')).toBeDefined();
  });
});

describe("the plugins' parts on the document page", () => {
  /** A fake UI file whose tab `history` and section `summary` say what they show. */
  const load = vi.fn(() =>
    Promise.resolve({
      default: {
        tabs: {
          history: ({ document }: { document: { title: string } }) => (
            <p>History of {document.title}</p>
          ),
        },
        sections: { summary: () => <p>A short summary</p> },
      },
    }),
  );

  it('puts the plugins’ tabs under “More”, each working as in the panel', async () => {
    pageApi.plugins = [
      plugin('auto-tag', 'Auto-tag', {
        tabs: [{ key: 'history', title: 'Auto-tag history', call: null, kind: 'read' }],
      }),
    ];
    const events = showPage({ load });

    const more = await screen.findByRole('tab', { name: 'More' });
    expect(tabNames()).toEqual(['Details', 'Access', 'Versions', 'More']);
    await events.click(more);
    await events.click(await screen.findByRole('menuitemradio', { name: 'Auto-tag history' }));

    const tab = screen.getByRole('tabpanel', { name: 'Auto-tag history' });
    expect(await within(tab).findByText('History of Lease')).toBeDefined();
  });

  it('shows the plugins’ sections in the Details tab', async () => {
    pageApi.plugins = [
      plugin('summary', 'Summary', {
        sections: [{ key: 'summary', title: 'Summary', call: null, kind: 'read' }],
      }),
    ];
    showPage({ load });

    const details = within(screen.getByRole('tabpanel', { name: 'Details' }));
    expect(await details.findByText('A short summary')).toBeDefined();
  });
});
