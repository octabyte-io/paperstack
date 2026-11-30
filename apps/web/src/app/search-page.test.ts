import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  topLevel: 'delete',
  can: ['documents.view', 'documents.download', 'documents.upload', 'documents.edit'],
};

/** Jane as an Editor: she may also move documents to the trash. */
const janeAsEditor = {
  ...jane,
  membership: { ...jane.membership, role: 'editor' },
  can: [...jane.can, 'documents.delete'],
};

/** The install's limits: 100 MB, PDFs only. */
const limits = {
  maxSizeBytes: 100 * 1024 * 1024,
  allowedTypes: [{ mimeType: 'application/pdf', extensions: ['pdf'] }],
};

/** Jane as a Viewer: she may look at and download documents, nothing more. */
const janeAsViewer = {
  ...jane,
  membership: { ...jane.membership, role: 'viewer' },
  can: ['documents.view', 'documents.download'],
};

const lina = { id: 'u2', name: 'Lina Park', deactivated: false };

const clientsId = '0190a1b2-c3d4-7e5f-8a9b-000000000001';
const acmeId = '0190a1b2-c3d4-7e5f-8a9b-000000000002';

const folder = (id: string, name: string, parentId: string | null) => ({
  id,
  parentId,
  name,
  limited: false,
  documentCount: 1,
  createdAt: '2026-10-09T16:21:00.000Z',
  updatedAt: '2026-10-09T16:21:00.000Z',
  level: 'delete',
});

const folders = [folder(clientsId, 'Clients', null), folder(acmeId, 'Acme Corp', clientsId)];

const document = (id: string, title: string, inFolder: { id: string; name: string } | null) => ({
  id,
  title,
  fileName: `${title}.pdf`,
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  versionNumber: 1,
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'delete',
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: lina,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: lina,
  tags: [],
  folder: inFolder,
  values: [],
});

const twoResults = [
  document('d2', 'Signed Contract 2024', { id: acmeId, name: 'Acme Corp' }),
  document('d1', 'contract notes', null),
];

/** The text of `html` (tags stripped). */
function textOf(html: string): string {
  return html
    .replace(/<!-- -->/g, '')
    .replace(/<template[^>]*>.*?<\/template>/gs, ' ')
    .replace(/<script[^>]*>.*?<\/script>/gs, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** The text of the result block of document `id`. */
const resultText = (html: string, id: string) =>
  textOf(new RegExp(`<li[^>]*data-document="${id}".*?</li>`, 's').exec(html)?.[0] ?? '');

describe('the Results page at /search', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in person; the streamed page is read whole. */
  async function open(path: string) {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    return {
      response,
      html,
      text: textOf(html),
      sidebar: /<aside[^>]*>(.*?)<\/aside>/s.exec(html)?.[1] ?? '',
    };
  }

  /** Makes the search for `q` answer `items` (then `nextCursor`), after `delayMs`. */
  const answerSearch = (
    q: string,
    items: object[],
    nextCursor: string | null = null,
    delayMs = 0,
  ) => {
    api.answer(`/api/v1/search?q=${encodeURIComponent(q)}`, {
      status: 200,
      body: JSON.stringify({ items, nextCursor, words: [] }),
      delayMs,
    });
  };

  const searchesAsked = () => api.received.filter(({ url }) => url.startsWith('/api/v1/search'));

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: folders, nextCursor: null, topDocumentCount: 1 }),
    });
    api.answer('/api/v1/uploads/limits', { status: 200, body: JSON.stringify(limits) });
    api.answer('/api/v1/tags', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  beforeEach(() => {
    api.answerMe(jane);
  });

  it('lists the results as blocks, each with its facts and folder path under the name', async () => {
    answerSearch('contract', twoResults);
    const { response, html } = await open('/search?q=contract');
    const results = [...html.matchAll(/<li[^>]*data-document="(\w+)"/g)].map((li) => li[1]);

    expect(response.status).toBe(200);
    expect(html).toContain('<title>Search · PaperStack</title>');
    expect(results).toEqual(['d2', 'd1']);
    expect(resultText(html, 'd2')).toContain('Signed Contract 2024');
    expect(resultText(html, 'd2')).toContain('Documents › Clients › Acme Corp');
    expect(resultText(html, 'd2')).toContain('PDF');
    expect(resultText(html, 'd1')).toContain('contract notes');
    expect(resultText(html, 'd1')).toContain('Documents');
    expect(html).toContain('aria-label="Download Signed Contract 2024"');
  });

  it('asks the api for the search words exactly as typed', async () => {
    answerSearch('Café  menu-2024', twoResults.slice(1));
    await open(`/search?q=${encodeURIComponent('Café  menu-2024')}`);

    expect(searchesAsked().at(-1)?.url).toBe(
      `/api/v1/search?q=${encodeURIComponent('Café  menu-2024')}`,
    );
  });

  it('shows grey placeholder rows while the results load', async () => {
    answerSearch('slow', twoResults, null, 1500);
    const { html } = await open('/search?q=slow');
    const placeholder = html.indexOf('aria-label="Loading results"');

    expect(placeholder).toBeGreaterThan(-1);
    expect(placeholder).toBeLessThan(html.indexOf('data-document="d2"'));
  });

  it('says no documents match, with what to try, when nothing is found', async () => {
    answerSearch('zebra', []);
    const { html, text } = await open('/search?q=zebra');

    expect(text).toContain('No documents match these search words.');
    expect(text).toContain('Try fewer words, or check the spelling of names.');
    expect(html).not.toContain('data-document=');
  });

  it.each(['/search', '/search?q=', '/search?q=%20%20', '/search?q=---', '/search?q=%20-.%2F%20'])(
    '%s asks to type something, without calling the api',
    async (path) => {
      const before = searchesAsked().length;
      const { response, text } = await open(path);

      expect(response.status).toBe(200);
      expect(text).toContain('Type something to search for');
      expect(searchesAsked()).toHaveLength(before);
    },
  );

  it('shows the api’s message when it refuses the search words', async () => {
    api.answer('/api/v1/search?q=too%20many', {
      status: 400,
      body: JSON.stringify({
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: 'The request is not valid.',
        code: 'validation_failed',
        errors: [{ field: 'q', message: 'Use at most 20 words.' }],
      }),
    });
    const { text } = await open('/search?q=too%20many');

    expect(text).toContain('Use at most 20 words.');
    expect(text).not.toContain('could not be loaded');
  });

  it('says the results could not be loaded when the api fails', async () => {
    api.answer('/api/v1/search?q=broken', { status: 500, body: '{}' });
    const { text } = await open('/search?q=broken');

    expect(text).toContain('Results could not be loaded');
  });

  it('says how long to wait, with Try again, when the flood limit refuses the search', async () => {
    api.answer('/api/v1/search?q=busy%20tag%3Ataxes', {
      status: 429,
      headers: { 'retry-after': '8' },
      body: JSON.stringify({ status: 429, code: 'rate_limited', detail: 'Too many requests.' }),
    });
    const { text } = await open('/search?q=busy%20tag%3Ataxes');

    expect(text).toContain('Too many searches right now. Try again in 8 seconds.');
    expect(text).toContain('Try again');
    expect(text).not.toContain('could not be loaded');
  });

  it('offers Show more only while the api has a next page', async () => {
    answerSearch('more', twoResults, 'next-page');
    answerSearch('last', twoResults);

    expect((await open('/search?q=more')).text).toContain('Show more');
    expect((await open('/search?q=last')).text).not.toContain('Show more');
  });

  it('shows nothing in the sidebar as the current place', async () => {
    answerSearch('contract', twoResults);
    const { sidebar } = await open('/search?q=contract');

    expect(sidebar).toContain('Documents');
    expect(sidebar).not.toContain('aria-current');
  });

  it('lets a Viewer open the results', async () => {
    api.answerMe(janeAsViewer);
    answerSearch('contract', twoResults);
    const { response, html } = await open('/search?q=contract');

    expect(response.status).toBe(200);
    expect(html).toContain('data-document="d2"');
  });

  describe('with a link to a result', () => {
    const leaseId = '0190a1b2-c3d4-7e5f-8a9b-000000000101';
    const lease = document(leaseId, 'Lease agreement 2019', null);
    const unavailable = 'This document isn&#x27;t available. It may have been deleted.';
    const limitsAsks = () => api.received.filter(({ url }) => url === '/api/v1/uploads/limits');
    const oneDocumentAsks = () =>
      api.received.filter(({ url }) => url.startsWith('/api/v1/documents/'));

    it('opens that document’s details panel over the results, though it isn’t among them', async () => {
      answerSearch('contract', twoResults);
      api.answer(`/api/v1/documents/${leaseId}`, { status: 200, body: JSON.stringify(lease) });
      const { response, html } = await open(`/search?q=contract&document=${leaseId}`);

      expect(response.status).toBe(200);
      expect(oneDocumentAsks().at(-1)?.headers.cookie).toBe(api.cookie);
      expect(html).toContain('Lease agreement 2019');
      expect(html).toContain('data-document="d2"');
      expect(html).not.toContain(`data-document="${leaseId}"`);
      expect(html).not.toContain(unavailable);
    });

    it('gives the details panel the upload limits, for an Editor’s new versions', async () => {
      api.answerMe(janeAsEditor);
      answerSearch('contract', twoResults);
      api.answer(`/api/v1/documents/${leaseId}`, { status: 200, body: JSON.stringify(lease) });
      const before = limitsAsks().length;
      const { html } = await open(`/search?q=contract&document=${leaseId}`);

      expect(html).toContain('data-document="d2"');
      expect(limitsAsks()).toHaveLength(before + 1);
      expect(limitsAsks().at(-1)?.headers.cookie).toBe(api.cookie);
    });

    it('shows a calm note above the results when the document is gone', async () => {
      answerSearch('contract', twoResults);
      api.answer(`/api/v1/documents/${leaseId}`, {
        status: 404,
        body: JSON.stringify({ code: 'document_not_found' }),
      });
      const { html } = await open(`/search?q=contract&document=${leaseId}`);

      expect(html).toContain(unavailable);
      expect(html.indexOf(unavailable)).toBeLessThan(html.indexOf('data-document="d2"'));
    });

    it('keeps the link and its preview in sign-in’s next when the session ended meanwhile', async () => {
      answerSearch('contract', twoResults);
      api.answer(`/api/v1/documents/${leaseId}`, {
        status: 401,
        body: JSON.stringify({ code: 'not_signed_in' }),
      });
      const { response, html } = await open(`/search?q=contract&document=${leaseId}&preview=1`);

      const next = encodeURIComponent(`/search?q=contract&document=${leaseId}&preview=1`);

      // The results stream in after the page began, so the page itself sends the visitor on.
      expect(response.status).toBe(200);
      expect(html).toContain(
        `<meta id="__next-page-redirect" http-equiv="refresh" content="1;url=/sign-in?next=${next}&amp;expired=1"/>`,
      );
    });
  });

  it('sends a signed-out visitor to sign in, coming back to the search', async () => {
    api.answerMe(undefined);
    const before = searchesAsked().length;
    const { response } = await open('/search?q=contract');

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toMatch(/^\/sign-in\?next=%2Fsearch%3Fq%3Dcontract/);
    expect(searchesAsked()).toHaveLength(before);
  });
});
