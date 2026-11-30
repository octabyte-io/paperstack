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
