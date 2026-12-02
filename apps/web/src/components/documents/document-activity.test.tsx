// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditEntry, AuditEntryPage } from '@/audit-entry';
import { showPage } from '@/testing/document-page';
import { janeMay, pageApi, resetPageApi } from '@/testing/document-page-api';
import { fakeScreenWidth } from '@/testing/screen-width';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, replace: () => undefined }),
  usePathname: () => '/documents/d1',
}));

vi.mock('@/lib/api/client', async () => ({
  createApiClient: (await import('@/testing/document-page-api')).fakePageClient,
}));

/** Daniel Reyes renaming the lease. */
const renamed: AuditEntry = {
  id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a2',
  happenedAt: '2026-10-17T15:38:12.000Z',
  activity: 'document.edited',
  doer: {
    kind: 'person',
    userId: 'u2',
    name: 'Daniel Reyes',
    email: 'daniel@harborpine.example',
    pluginName: null,
    pluginVersion: null,
  },
  subject: { kind: 'document', id: 'd1', name: 'Lease' },
  details: { title: { from: 'Lease 2026', to: 'Lease' } },
  causedBy: null,
  startedCount: 0,
  ip: '203.0.113.5',
  userAgent: null,
  browser: null,
  os: null,
  accessToken: null,
  throughPlugin: null,
  fromCommandLine: false,
};

/** Sara Hill moving it, before that. */
const moved: AuditEntry = {
  ...renamed,
  id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a1',
  happenedAt: '2026-10-12T09:00:00.000Z',
  activity: 'document.moved',
  doer: { ...renamed.doer, userId: 'u3', name: 'Sara Hill', email: 'sara@harborpine.example' },
  details: {},
};

/** Sara Hill uploading it, first of all. */
const uploaded: AuditEntry = {
  ...moved,
  id: '0190a1b2-c3d4-7e5f-8a9b-0000000000a0',
  happenedAt: '2026-09-10T12:00:00.000Z',
  activity: 'document.uploaded',
};

/** The audit list queries the page asked for. */
let listed: URLSearchParams[];
/** The audit log's pages for the lease: the first, and the one after cursor `page-2`. */
let pages: { first: AuditEntryPage; second: AuditEntryPage };

beforeEach(() => {
  resetPageApi();
  listed = [];
  pages = {
    first: { items: [renamed, moved], nextCursor: 'page-2' },
    second: { items: [uploaded], nextCursor: null },
  };
  pageApi.extra = (request) => {
    const url = new URL(request.url);
    if (url.pathname !== '/api/v1/audit-entries') return undefined;
    listed.push(url.searchParams);
    const page = url.searchParams.get('cursor') === 'page-2' ? pages.second : pages.first;
    return Promise.resolve(Response.json(page));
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

/** Someone who may view the audit log (the Owner). */
const auditViewer = { ...janeMay, canViewAudit: true };

const tabNames = () =>
  within(screen.getByRole('tablist', { name: 'Show' }))
    .getAllByRole('tab')
    .map((tab) => tab.textContent);

/** The Activity tab's entries as shown, each as its text, once they show. */
async function entries(): Promise<string[]> {
  const list = await screen.findByRole('list', { name: 'Audit entries' });
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent);
}

describe("the document page's Activity tab", () => {
  it('comes after Versions for someone who may view the audit log', () => {
    showPage({ may: auditViewer });

    expect(tabNames()).toEqual(['Details', 'Access', 'Versions', 'Activity']);
  });

  it('is not there for someone who may not view the audit log', () => {
    showPage({ may: { ...janeMay, canViewAudit: false } });

    expect(tabNames()).toEqual(['Details', 'Access', 'Versions']);
  });

  it('shows its content as the Activity tab panel, as the other tabs do', async () => {
    const events = showPage({ may: auditViewer });

    await events.click(screen.getByRole('tab', { name: 'Activity' }));

    const panel = screen.getByRole('tabpanel', { name: 'Activity' });
    expect(within(panel).getByRole('link', { name: 'See all in the audit log' })).toBeDefined();
  });

  it('lists the audit entries about the document, newest first, with who, what and when', async () => {
    const events = showPage({ may: auditViewer });

    await events.click(screen.getByRole('tab', { name: 'Activity' }));
    const shown = await entries();

    expect(listed[0]?.get('subject')).toBe('d1');
    expect(shown).toHaveLength(2);
    expect(shown[0]).toContain('Daniel Reyes edited a document’s details');
    expect(shown[1]).toContain('Sara Hill moved a document');
    const times = screen.getByRole('list', { name: 'Audit entries' }).querySelectorAll('time');
    expect([...times].map((time) => time.getAttribute('datetime'))).toEqual([
      '2026-10-17T15:38:12.000Z',
      '2026-10-12T09:00:00.000Z',
    ]);
  });

  it('loads older entries under the shown ones with "Show older entries", until there are none', async () => {
    const events = showPage({ may: auditViewer });

    await events.click(screen.getByRole('tab', { name: 'Activity' }));
    await entries();
    await events.click(screen.getByRole('button', { name: 'Show older entries' }));

    expect(await screen.findByText('Sara Hill uploaded a document')).toBeDefined();
    expect(await entries()).toHaveLength(3);
    expect(listed[1]?.get('subject')).toBe('d1');
    expect(screen.queryByRole('button', { name: 'Show older entries' })).toBeNull();
  });

  it('opens the audit log filtered to the document with "See all in the audit log"', async () => {
    const events = showPage({ may: auditViewer });

    await events.click(screen.getByRole('tab', { name: 'Activity' }));

    const link = await screen.findByRole('link', { name: 'See all in the audit log' });
    expect(link.getAttribute('href')).toBe('/settings/audit-log?subject=d1');
  });

  it('says so when the document has no audit entries yet', async () => {
    pages.first = { items: [], nextCursor: null };
    const events = showPage({ may: auditViewer });

    await events.click(screen.getByRole('tab', { name: 'Activity' }));

    expect(await screen.findByText('Nothing in the audit log for this document yet')).toBeDefined();
    expect(screen.queryByRole('list', { name: 'Audit entries' })).toBeNull();
  });

  it('says the audit entries could not be loaded when the audit log does not answer', async () => {
    pageApi.extra = (request) =>
      new URL(request.url).pathname === '/api/v1/audit-entries'
        ? Promise.resolve(new Response(null, { status: 500 }))
        : undefined;
    const events = showPage({ may: auditViewer });

    await events.click(screen.getByRole('tab', { name: 'Activity' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'The audit entries could not be loaded.',
    );
  });
});
