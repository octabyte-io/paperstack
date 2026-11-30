// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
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
 * The fake api: each document's history (newest first, one page), what each preview address
 * answers (any other one answers `404 version_not_found`), and the preview addresses asked for.
 */
const api = vi.hoisted(() => ({
  histories: new Map<string, Version[]>(),
  previews: new Map<string, () => Response>(),
  asked: [] as string[],
}));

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
        const history = /^\/api\/v1\/documents\/([^/]+)\/versions$/.exec(pathname);
        if (history)
          return Promise.resolve(
            Response.json({ items: api.histories.get(history[1] ?? '') ?? [], nextCursor: null }),
          );
        if (!pathname.endsWith('/preview'))
          return Promise.resolve(Response.json({ items: [], nextCursor: null }));
        api.asked.push(pathname);
        const preview = api.previews.get(pathname);
        return Promise.resolve(
          preview ? preview() : Response.json({ code: 'version_not_found' }, { status: 404 }),
        );
      },
    }),
}));

const sara = { id: 'u2', name: 'Sara Hill', deactivated: false };

const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A document of the list at version `versionNumber`, saved as `fileName` of type `mimeType`. */
function document(
  id: string,
  title: string,
  fileName: string,
  mimeType: string,
  versionNumber: number,
): Document {
  return {
    id,
    title,
    fileName,
    description: '',
    mimeType,
    sizeBytes: 4096,
    versionNumber,
    versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
    thumbnailUrl: null,
    thumbnailPending: false,
    level: 'delete',
    limited: false,
    pluginsCanSee: true,
    createdAt: '2026-03-12T12:00:00.000Z',
    createdBy: sara,
    updatedAt: '2026-10-01T12:00:00.000Z',
    updatedBy: sara,
    tags: [],
    folder: null,
    values: [],
  };
}

/** Version `number`, saved as `fileName` of type `mimeType` on `createdAt`. */
function version(number: number, fileName: string, mimeType: string, createdAt: string): Version {
  return {
    number,
    fileName,
    mimeType,
    sizeBytes: 1024 * number,
    sha256: String(number).repeat(64),
    changeNote: '',
    restoredFrom: null,
    createdAt,
    createdBy: sara,
  };
}

// The report is a DOCX now; it was a scanned PNG, and a PDF before that.
const report = document('d1', 'Report', 'Report.docx', docx, 3);
const reportHistory = [
  version(3, 'Report.docx', docx, '2026-10-01T12:00:00.000Z'),
  version(2, 'Report scan.png', 'image/png', '2026-06-20T12:00:00.000Z'),
  version(1, 'Report.pdf', 'application/pdf', '2026-03-12T12:00:00.000Z'),
];
// The plan is a PNG now; it was a DOCX before.
const plan = document('d2', 'Plan', 'Plan.png', 'image/png', 2);
const planHistory = [
  version(2, 'Plan.png', 'image/png', '2026-10-01T12:00:00.000Z'),
  version(1, 'Plan.docx', docx, '2026-03-12T12:00:00.000Z'),
];

const png = () => new Response(new Blob(['png'], { type: 'image/png' }));

beforeEach(() => {
  api.histories = new Map([
    ['d1', reportHistory],
    ['d2', planHistory],
  ]);
  api.previews = new Map([
    ['/api/v1/documents/d1/versions/2/preview', png],
    ['/api/v1/documents/d1/versions/1/preview', png],
    ['/api/v1/documents/d2/preview', png],
  ]);
  api.asked = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  // jsdom has no object URLs.
  URL.createObjectURL = () => 'blob:picture';
  URL.revokeObjectURL = () => undefined;
  fakeScreenWidth(false);
  window.history.replaceState(null, '', '/?tag=t1');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * The Documents list of the report and the plan, for someone who may (or may not) download,
 * opened from a link to `linked` with its viewer open on its older `version` (as the link writes
 * it), which the address bar also shows.
 */
function showList({
  canDownload = true,
  linked,
  version,
}: { canDownload?: boolean; linked?: Document; version?: string } = {}) {
  if (linked && version !== undefined)
    window.history.replaceState(null, '', `/?tag=t1&document=${linked.id}&preview=${version}`);
  const events = userEvent.setup();
  render(
    <DocumentList
      folders={[]}
      topDocumentCount={2}
      firstPage={{ items: [report, plan], nextCursor: null }}
      limits={limits}
      canEdit={false}
      canDownload={canDownload}
      canCreateTags={false}
      canDelete={false}
      canManageFolders={false}
      canDeleteFolders={false}
      accessManager={undefined}
      canUpload
      topLevel="delete"
      linked={linked}
      linkedPreview={version !== undefined}
      linkedVersion={version}
    />,
  );
  return events;
}

const rowOf = (title: string) => screen.getByRole('row', { name: new RegExp(title) });
const viewer = (title: string) => screen.getByRole('dialog', { name: `Preview of ${title}` });
const noViewer = () => screen.queryByRole('dialog', { name: /^Preview of/ });
const address = () => window.location.pathname + window.location.search;

/** Opens `title`'s details on the Versions tab, and gives the entry of each version by number. */
async function openVersions(events: ReturnType<typeof showList>, title: string) {
  await events.click(within(rowOf(title)).getByText(title));
  await events.click(screen.getByRole('tab', { name: 'Versions' }));
  const timeline = await screen.findByRole('region', { name: 'Version history' });
  await within(timeline).findAllByRole('listitem');
  return (number: number) => {
    const found = within(timeline)
      .getAllByRole('listitem')
      .find((each) => within(each).queryByText(`Version ${String(number)}`, { exact: true }));
    if (!found) throw new Error(`No entry for version ${String(number)}`);
    return found;
  };
}

describe('the Versions tab’s Preview', () => {
  it('shows on versions whose own type can be previewed, next to Download', async () => {
    const entry = await openVersions(showList(), 'Report');
    expect(within(entry(3)).queryByRole('button', { name: /^Preview/ })).toBeNull();
    expect(within(entry(3)).getByRole('link', { name: 'Download version 3' })).toBeDefined();
    expect(within(entry(2)).getByRole('button', { name: 'Preview version 2' })).toBeDefined();
    // An old PDF previews though the report is a DOCX now.
    expect(within(entry(1)).getByRole('button', { name: 'Preview version 1' })).toBeDefined();
  });

  it('is offered even to someone who may not download: previewing only needs View', async () => {
    const entry = await openVersions(showList({ canDownload: false }), 'Report');
    expect(within(entry(2)).getByRole('button', { name: /^Preview/ })).toBeDefined();
  });

  it('opens the normal preview from the current version', async () => {
    const events = showList();
    const entry = await openVersions(events, 'Plan');
    await events.click(within(entry(2)).getByRole('button', { name: 'Preview version 2' }));
    const shown = viewer('Plan');
    expect(address()).toBe('/?tag=t1&document=d2&preview');
    expect(await within(shown).findByRole('img', { name: 'Plan' })).toBeDefined();
    expect(api.asked).toEqual(['/api/v1/documents/d2/preview']);
    expect(within(shown).queryByText(/Older version/)).toBeNull();
    expect(within(shown).getByRole('link', { name: 'Download Plan' }).getAttribute('href')).toBe(
      '/api/v1/documents/d2/download',
    );
  });
});

describe('previewing an older version', () => {
  it('opens it tagged as older, with its own Download and address', async () => {
    const events = showList();
    const entry = await openVersions(events, 'Report');
    await events.click(within(entry(2)).getByRole('button', { name: 'Preview version 2' }));
    const shown = viewer('Report');
    expect(address()).toBe('/?tag=t1&document=d1&preview=2');
    expect(await within(shown).findByRole('img', { name: 'Report' })).toBeDefined();
    expect(api.asked).toEqual(['/api/v1/documents/d1/versions/2/preview']);
    expect(within(shown).getByText('Version 2 · Jun 20, 2026 · Older version')).toBeDefined();
    expect(within(shown).getByText('Report scan.png', { exact: false })).toBeDefined();
    const download = within(shown).getByRole('link', { name: 'Download version 2' });
    expect(download.textContent).toBe('Download version 2');
    expect(download.getAttribute('href')).toBe('/api/v1/documents/d1/versions/2/download');
  });

  it('closes back to the document’s Versions tab', async () => {
    const events = showList();
    const entry = await openVersions(events, 'Report');
    await events.click(within(entry(1)).getByRole('button', { name: 'Preview version 1' }));
    expect(viewer('Report')).toBeDefined();
    await events.keyboard('{Escape}');
    expect(noViewer()).toBeNull();
    await waitFor(() => {
      expect(address()).toBe('/?tag=t1&document=d1');
    });
    const panel = screen.getByRole('dialog', { name: 'Details for Report' });
    expect(within(panel).getByRole('region', { name: 'Version history' })).toBeDefined();
  });

  it('opens straight away from its link', async () => {
    showList({ linked: report, version: '2' });
    const shown = viewer('Report');
    expect(await within(shown).findByRole('img', { name: 'Report' })).toBeDefined();
    expect(within(shown).getByText('Version 2 · Jun 20, 2026 · Older version')).toBeDefined();
    expect(within(shown).getByRole('link', { name: 'Download version 2' })).toBeDefined();
  });

  it('opens the normal preview from a link naming the current version', async () => {
    showList({ linked: plan, version: '2' });
    const shown = viewer('Plan');
    expect(await within(shown).findByRole('img', { name: 'Plan' })).toBeDefined();
    expect(api.asked).toEqual(['/api/v1/documents/d2/preview']);
    expect(within(shown).queryByText(/Older version/)).toBeNull();
  });

  it('says “Version not found” for a number the document doesn’t have', async () => {
    showList({ linked: report, version: '9' });
    expect(await within(viewer('Report')).findByText('Version not found')).toBeDefined();
  });

  it('says “Version not found” when the api has no such version', async () => {
    api.previews.delete('/api/v1/documents/d1/versions/2/preview');
    showList({ linked: report, version: '2' });
    expect(await within(viewer('Report')).findByText('Version not found')).toBeDefined();
    expect(api.asked).toEqual(['/api/v1/documents/d1/versions/2/preview']);
  });

  it('shows “No preview yet” with that version’s Download for a type it can’t draw', async () => {
    showList({ linked: plan, version: '1' });
    const shown = viewer('Plan');
    expect(await within(shown).findByText('No preview yet')).toBeDefined();
    const downloads = within(shown).getAllByRole('link', { name: 'Download version 1' });
    expect(downloads).toHaveLength(2);
    for (const download of downloads)
      expect(download.getAttribute('href')).toBe('/api/v1/documents/d2/versions/1/download');
    expect(api.asked).toEqual([]);
  });
});

describe('the Versions tab’s Preview over the viewer', () => {
  /** Opens Info over the viewer on `title` and its Versions tab; gives each version's entry. */
  async function versionsOverViewer(events: ReturnType<typeof showList>, title: string) {
    await events.click(within(viewer(title)).getByRole('button', { name: 'Info' }));
    const panel = screen.getByRole('dialog', { name: `Details for ${title}` });
    await events.click(within(panel).getByRole('tab', { name: 'Versions' }));
    const timeline = await within(panel).findByRole('region', { name: 'Version history' });
    await within(timeline).findAllByRole('listitem');
    return (number: number) => {
      const found = within(timeline)
        .getAllByRole('listitem')
        .find((each) => within(each).queryByText(`Version ${String(number)}`, { exact: true }));
      if (!found) throw new Error(`No entry for version ${String(number)}`);
      return found;
    };
  }

  it('switches the open viewer to an older version, adding no history step', async () => {
    const events = showList();
    await events.click(within(rowOf('Report')).getByRole('button', { name: 'Preview Report' }));
    const steps = window.history.length;
    const entry = await versionsOverViewer(events, 'Report');
    await events.click(within(entry(2)).getByRole('button', { name: 'Preview version 2' }));
    expect(address()).toBe('/?tag=t1&document=d1&preview=2');
    expect(
      await within(viewer('Report')).findByText('Version 2 · Jun 20, 2026 · Older version'),
    ).toBeDefined();
    await events.click(within(entry(1)).getByRole('button', { name: 'Preview version 1' }));
    expect(address()).toBe('/?tag=t1&document=d1&preview=1');
    expect(
      await within(viewer('Report')).findByText('Version 1 · Mar 12, 2026 · Older version'),
    ).toBeDefined();
    expect(window.history.length).toBe(steps);
    // The document's own Preview and Move to trash stay away over the viewer.
    const panel = screen.getByRole('dialog', { name: 'Details for Report' });
    await events.click(within(panel).getByRole('tab', { name: 'Details' }));
    expect(within(panel).queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: /trash/i })).toBeNull();
  });

  it('switches back to the normal preview from the current version', async () => {
    const events = showList({ linked: plan, version: '1' });
    expect(await within(viewer('Plan')).findByText('No preview yet')).toBeDefined();
    const steps = window.history.length;
    const entry = await versionsOverViewer(events, 'Plan');
    await events.click(within(entry(2)).getByRole('button', { name: 'Preview version 2' }));
    expect(address()).toBe('/?tag=t1&document=d2&preview');
    expect(await within(viewer('Plan')).findByRole('img', { name: 'Plan' })).toBeDefined();
    expect(within(viewer('Plan')).queryByText(/Older version/)).toBeNull();
    expect(window.history.length).toBe(steps);
  });
});
