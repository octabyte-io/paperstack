import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: ['documents.view', 'documents.download', 'documents.upload', 'documents.edit'],
};

/** Jane as a Viewer: she may look at and download documents, nothing more. */
const janeAsViewer = {
  ...jane,
  membership: { ...jane.membership, role: 'viewer' },
  can: ['documents.view', 'documents.download'],
};

const limits = { maxSizeBytes: 100 * 1024 * 1024, allowedTypes: null };
const lina = { id: 'u2', name: 'Lina Park', deactivated: false };

const clientsId = '0190a1b2-c3d4-7e5f-8a9b-000000000001';
const acmeFolderId = '0190a1b2-c3d4-7e5f-8a9b-000000000002';
const invoiceId = '0190a1b2-c3d4-7e5f-8a9b-0000000000a1';
const acmeId = '0190a1b2-c3d4-7e5f-8a9b-0000000000a2';
const draftId = '0190a1b2-c3d4-7e5f-8a9b-0000000000a3';

const invoice = { id: invoiceId, name: 'Invoice', color: 'green' };
const acme = { id: acmeId, name: 'Acme', color: 'blue' };

const folders = [
  {
    id: clientsId,
    parentId: null,
    name: 'Clients',
    limited: false,
    documentCount: 0,
    createdAt: '2026-10-09T16:21:00.000Z',
    updatedAt: '2026-10-09T16:21:00.000Z',
  },
  {
    id: acmeFolderId,
    parentId: clientsId,
    name: 'Acme Corp',
    limited: false,
    documentCount: 1,
    createdAt: '2026-10-09T16:21:00.000Z',
    updatedAt: '2026-10-09T16:21:00.000Z',
  },
];

const document = (id: string, title: string, tags: object[], folder: object | null = null) => ({
  id,
  title,
  fileName: `${title}.pdf`,
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 1024,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: lina,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: lina,
  tags,
  folder,
});

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The ids of the folder rows, then the document rows, in the order the table shows them. */
const rowsOf = (html: string) =>
  [...html.matchAll(/role="row"[^>]*data-(folder|document)="([\w-]+)"/g)].map(
    ([, kind, id]) => `${String(kind)}:${String(id)}`,
  );

/** The names on the chosen-tag chips in `html`. */
const chipsOf = (html: string) =>
  [...html.matchAll(/aria-label="Remove ([^"]*) from the filter"/g)].map(([, name]) => name);

/** The page's html under the top bar, where the filter field sits above the list. */
const pageOf = (html: string) => /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '';

/** The filter field's chips and box in `html`, up to its input. */
const filterFieldOf = (html: string) =>
  /<label[^>]*>\s*<svg[^>]*lucide-tags.*?aria-label="Filter by tag or field"/s.exec(html)?.[0] ??
  '';

/** The names on the chosen-tag chips in the page's filter field. */
const chosenOf = (html: string) => chipsOf(filterFieldOf(pageOf(html)));

/** The filter field's box in `html`: its tag, or '' when there is none. */
const fieldOf = (html: string) =>
  /<input[^>]*aria-label="Filter by tag or field"[^>]*>/.exec(html)?.[0] ?? '';

describe('the documents list filtered by tags', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /**
   * Answers the documents list asked with exactly `query` with `items`; without a query, every list
   * not answered otherwise (an answer for one query stays for the rest of the file).
   */
  function listAnswers(items: object[], query = '') {
    api.answer(`/api/v1/documents${query}`, {
      status: 200,
      body: JSON.stringify({ items, nextCursor: null }),
    });
  }

  /** Opens `path` as the signed-in person. */
  async function open(path: string) {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    return { response, html, main: textOf(html, /<main[^>]*>(.*?)<\/main>/s) };
  }

  /** The documents lists the page asked the api for since `from`. */
  const listsAsked = (from: number) =>
    api.received
      .slice(from)
      .filter(({ url }) => url.startsWith('/api/v1/documents?'))
      .map(({ url }) => url);

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/uploads/limits', { status: 200, body: JSON.stringify(limits) });
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: folders, nextCursor: null, topDocumentCount: 0 }),
    });
    api.answer('/api/v1/tags', {
      status: 200,
      body: JSON.stringify({
        items: [invoice, acme].map((tag) => ({ ...tag, documentCount: 1 })),
        nextCursor: null,
      }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  beforeEach(() => {
    api.answerMe(jane);
    listAnswers([]);
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('reads ?tag= on load and asks for the whole list with every chosen tag, top folders hidden', async () => {
    const from = api.received.length;
    listAnswers([document('d1', 'Lease', [acme, invoice])]);

    const { html } = await open(`/?tag=${invoiceId}&tag=${acmeId}`);

    expect(listsAsked(from)).toEqual([`/api/v1/documents?tag=${invoiceId}&tag=${acmeId}`]);
    expect(rowsOf(html)).toEqual(['document:d1']);
    expect(chosenOf(html)).toEqual(['Invoice', 'Acme']);
  });

  it('shows the filter field on the page, empty with "Filter by tag or field…" without ?tag=', async () => {
    const { html } = await open('/');

    expect(fieldOf(pageOf(html))).toContain('placeholder="Filter by tag or field…"');
    expect(pageOf(html)).not.toContain('aria-label="Clear the filter"');
  });

  it('shows the chosen tags in the field as chips with ×, "Add a tag or field…" and the clear-all ×', async () => {
    listAnswers([document('d1', 'Lease', [acme, invoice])], `?tag=${invoiceId}`);

    const { html } = await open(`/?tag=${invoiceId}`);

    expect(chosenOf(html)).toEqual(['Invoice']);
    expect(fieldOf(pageOf(html))).toContain('placeholder="Add a tag or field…"');
    expect(pageOf(html)).toMatch(/<button[^>]*aria-label="Clear the filter"/);
  });

  it('puts the one filter field above the list at every screen size, not in the top bar', async () => {
    listAnswers([document('d1', 'Lease', [acme, invoice])], `?tag=${invoiceId}`);

    const { html } = await open(`/?tag=${invoiceId}`);
    const content = pageOf(html);
    const field = fieldOf(content);
    const header = /<header[^>]*>(.*?)<\/header>/s.exec(html)?.[1] ?? '';

    expect(field).not.toBe('');
    expect([...content.matchAll(/aria-label="Filter by tag or field"/g)]).toHaveLength(1);
    expect(content.indexOf(field)).toBeLessThan(content.indexOf('data-document="d1"'));
    expect(content).not.toMatch(/class="relative min-w-0[^"]*hidden/);
    expect(fieldOf(header)).toBe('');
    expect(header).toContain('aria-label="Search documents"');
    expect(chipsOf(content)).toEqual(['Invoice']);
    expect(content).not.toContain('Documents with every tag');
  });

  it('lets a row tag chip add that tag to the filter', async () => {
    listAnswers([document('d1', 'Lease', [acme, invoice])], `?tag=${invoiceId}`);

    const { html } = await open(`/?tag=${invoiceId}`);

    expect(html).toMatch(/<button[^>]*aria-label="Filter by Acme"/);
    expect(html).toMatch(/<button[^>]*aria-label="Filter by Invoice"/);
  });

  it('shows no chosen tags and the top folders without ?tag=', async () => {
    const { html } = await open('/');

    expect(chosenOf(html)).toEqual([]);
    expect(rowsOf(html)).toEqual([`folder:${clientsId}`]);
  });

  it('shows "No documents have all these tags" with the chosen chips and "Clear the filter" when nothing matches', async () => {
    const { html, main } = await open(`/?tag=${invoiceId}&tag=${acmeId}`);

    expect(main).toContain('No documents have all these tags');
    expect(chosenOf(html)).toEqual(['Invoice', 'Acme']);
    expect(html).toMatch(/<button[^>]*>Clear the filter<\/button>/);
    expect(main).not.toContain('Upload your first documents');
  });

  it('drops a tag the api no longer has, asks again without it and says so', async () => {
    const from = api.received.length;
    api.answer(`/api/v1/documents?tag=${invoiceId}&tag=${draftId}`, {
      status: 404,
      body: JSON.stringify({ code: 'tag_not_found', tagIds: [draftId] }),
    });
    listAnswers([document('d1', 'Lease', [invoice])], `?tag=${invoiceId}`);

    const { html, main } = await open(`/?tag=${invoiceId}&tag=${draftId}`);

    expect(listsAsked(from)).toEqual([
      `/api/v1/documents?tag=${invoiceId}&tag=${draftId}`,
      `/api/v1/documents?tag=${invoiceId}`,
    ]);
    expect(main).toContain('A tag in this link no longer exists');
    expect(chosenOf(html)).toEqual(['Invoice']);
    expect(rowsOf(html)).toEqual(['document:d1']);
  });

  it('keeps the first 10 tags of a link with more, in lower case, and says so', async () => {
    const from = api.received.length;
    const ids = Array.from(
      { length: 11 },
      (_, n) => `0190a1b2-c3d4-7e5f-8a9b-0000000001${String(n).padStart(2, '0')}`,
    );
    const tagQuery = (list: string[]) => list.map((id) => `tag=${id}`).join('&');

    const { main } = await open(
      `/?${tagQuery(ids.map((id) => id.toUpperCase()))}&tag=${ids[0] ?? ''}`,
    );

    expect(listsAsked(from)).toEqual([`/api/v1/documents?${tagQuery(ids.slice(0, 10))}`]);
    expect(main).toContain(
      'A filter can have at most 10 tags, so only the first 10 in this link are used',
    );
  });

  it("narrows a folder's own documents and hides its subfolders while the filter is on", async () => {
    const from = api.received.length;
    const inClients = { id: clientsId, name: 'Clients' };
    listAnswers([document('d2', 'Contract', [invoice], inClients)]);

    const { html } = await open(`/folders/${clientsId}?tag=${invoiceId}`);

    expect(listsAsked(from)).toEqual([`/api/v1/documents?folder=${clientsId}&tag=${invoiceId}`]);
    expect(rowsOf(html)).toEqual(['document:d2']);
    expect(chosenOf(html)).toEqual(['Invoice']);
  });

  it('lets a Viewer filter and click row tags', async () => {
    api.answerMe(janeAsViewer);
    listAnswers([document('d1', 'Lease', [invoice])], `?tag=${invoiceId}`);

    const { response, html } = await open(`/?tag=${invoiceId}`);

    expect(response.status).toBe(200);
    expect(fieldOf(pageOf(html))).not.toBe('');
    expect(chosenOf(html)).toEqual(['Invoice']);
    expect(html).toMatch(/<button[^>]*aria-label="Filter by Invoice"/);
    // Selection boxes for Export, which a Viewer may start even on View-only documents.
    expect(html).toContain('aria-label="Select Lease"');
  });
});
