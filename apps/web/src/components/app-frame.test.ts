import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const member = (logoUrl: string | null) => ({
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'member' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl },
  can: ['documents.view', 'documents.download', 'documents.upload'],
});

/** The top bar of a page. */
const headerOf = (html: string) => /<header[^>]*>(.*?)<\/header>/s.exec(html)?.[1] ?? '';

/** The top bar's search box. */
const searchBoxOf = (header: string) =>
  /<input[^>]*aria-label="Search documents"[^>]*>/.exec(header)?.[0] ?? '';

/** The top-left corner of the top bar: the home link that opens the header. */
function cornerOf(html: string): string {
  return /<a[^>]*href="\/"[^>]*>(.*?)<\/a>/s.exec(headerOf(html))?.[1] ?? '';
}

/** The visible text of some HTML: tags stripped, spaces collapsed. */
function textOf(html: string): string {
  return html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

describe("the app frame's top bar", () => {
  let api: FakeApi;
  let web: RunningWeb;

  async function open(path: string, cookie?: string): Promise<string> {
    const response = await fetch(`${web.url}${path}`, {
      headers: cookie ? { cookie } : {},
      redirect: 'manual',
    });
    return response.text();
  }

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.beHealthy('9.8.7-fake');
    api.answer('/api/v1/documents', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null }),
    });
    api.answer('/api/v1/uploads/limits', {
      status: 200,
      body: JSON.stringify({ maxSizeBytes: 100 * 1024 * 1024, allowedTypes: null }),
    });
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null, topDocumentCount: 0 }),
    });
    api.answer(`/api/v1/search?q=${encodeURIComponent('tax & 2026')}`, {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it("shows the organization's logo, its name and a small PaperStack line under it", async () => {
    api.answerMe(member('/api/v1/organization/logo/l1'));

    const corner = cornerOf(await open('/', api.cookie));

    expect(corner).toMatch(/<img[^>]*src="\/api\/v1\/organization\/logo\/l1"/);
    expect(textOf(corner)).toBe('Acme Inc. PaperStack');
    expect(corner).not.toContain('lucide-layers');
  });

  it('shows the first letter of the name on a tile when there is no logo', async () => {
    api.answerMe(member(null));

    const corner = cornerOf(await open('/', api.cookie));

    expect(corner).not.toContain('<img');
    expect(textOf(corner)).toBe('A Acme Inc. PaperStack');
    expect(corner).toMatch(/class="[^"]*bg-primary[^"]*"[^>]*>A</);
  });

  it('keeps the PaperStack mark on the public status page', async () => {
    api.answerMe(undefined);

    const corner = cornerOf(await open('/status'));

    expect(corner).toContain('lucide-layers');
    expect(textOf(corner)).toBe('PaperStack');
    expect(corner).not.toContain('<img');
  });

  it('holds the search box in the top bar, empty away from the results', async () => {
    api.answerMe(member(null));

    const header = headerOf(await open('/', api.cookie));

    expect(searchBoxOf(header)).toMatch(/value=""/);
    expect(header).not.toContain('Search arrives in a later version');
  });

  it("shows the address's search words in the box on the results page", async () => {
    api.answerMe(member(null));

    const header = headerOf(
      await open(`/search?q=${encodeURIComponent('tax & 2026')}`, api.cookie),
    );

    expect(searchBoxOf(header)).toMatch(/value="tax &amp; 2026"/);
  });

  it('shows no search box on the public status page', async () => {
    api.answerMe(undefined);

    expect(headerOf(await open('/status'))).not.toContain('Search documents');
  });
});

describe("the document page's and the plugin page's place in the frame", () => {
  let api: FakeApi;
  let web: RunningWeb;
  const ann = { id: 'u2', name: 'Ann Lee', deactivated: false };
  const leaseId = '2d9e5d40-8c73-4e65-9c2b-5f4d3e6a7b82';

  /** The text of each sidebar link marked as the page open now, in order. */
  async function currentPlaces(path: string): Promise<string[]> {
    const html = await (
      await fetch(`${web.url}${path}`, { headers: { cookie: api.cookie } })
    ).text();
    return [...html.matchAll(/<a(?=[^>]*aria-current="page")[^>]*>(.*?)<\/a>/gs)].map((found) =>
      textOf(found[1] ?? ''),
    );
  }

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/uploads/limits', {
      status: 200,
      body: JSON.stringify({ maxSizeBytes: 100 * 1024 * 1024, allowedTypes: null }),
    });
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null, topDocumentCount: 1 }),
    });
    api.answer(`/api/v1/documents/${leaseId}`, {
      status: 200,
      body: JSON.stringify({
        id: leaseId,
        title: 'Lease 2026',
        fileName: 'lease.pdf',
        description: '',
        mimeType: 'application/pdf',
        sizeBytes: 1_258_291,
        versionNumber: 1,
        versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
        thumbnailUrl: null,
        thumbnailPending: false,
        level: 'manage',
        limited: false,
        pluginsCanSee: false,
        createdAt: '2026-10-09T16:21:00.000Z',
        createdBy: ann,
        updatedAt: '2026-10-09T16:21:00.000Z',
        updatedBy: ann,
        tags: [],
        folder: null,
        values: [],
      }),
    });
    api.answer('/api/v1/plugins', {
      status: 200,
      body: JSON.stringify({
        paperstackVersion: '1.0.0',
        plugins: [
          {
            name: 'ocr',
            displayName: 'OCR',
            description: 'Reads the words in scans and photos.',
            version: '1.2.0',
            paperstack: '>=1.0.0',
            scopes: [],
            events: [],
            commands: [],
            requires: [],
            unmetNeeds: [],
            neededBy: [],
            official: 'yes',
            settingsSection: null,
            adds: [],
            state: 'available',
            runs: false,
            installed: null,
            problems: [],
          },
        ],
        unreadable: [],
        kept: [],
      }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('puts the document page under Documents', async () => {
    api.answerMe(member(null));

    expect(await currentPlaces(`/documents/${leaseId}`)).toEqual(['Documents']);
  });

  it('puts the plugin page under Settings › Plugins', async () => {
    api.answerMe({
      ...member(null),
      membership: { id: 'm1', organizationId: 'o1', role: 'admin' },
      can: [...member(null).can, 'organization.editSettings', 'plugins.manage'],
    });

    expect(await currentPlaces('/settings/plugins/ocr')).toEqual(['Settings', 'Plugins']);
  });
});
