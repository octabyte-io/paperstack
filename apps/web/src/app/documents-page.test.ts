import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: false },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  topLevel: 'delete',
  can: [
    'documents.view',
    'documents.download',
    'documents.upload',
    'documents.edit',
    'team.view',
    'team.invite',
    'organization.editSettings',
  ],
};

/** Jane as a Viewer: she may look at and download documents, not upload them. */
const janeAsViewer = {
  ...jane,
  membership: { ...jane.membership, role: 'viewer' },
  can: ['documents.view', 'documents.download'],
};

const lina = { id: 'u2', name: 'Lina Park', deactivated: false };

/** The install's limits: 100 MB, and seven types allowed. */
const limits = {
  maxSizeBytes: 100 * 1024 * 1024,
  allowedTypes: [
    { mimeType: 'application/pdf', extensions: ['pdf'] },
    { mimeType: 'image/jpeg', extensions: ['jpg', 'jpeg'] },
    { mimeType: 'image/png', extensions: ['png'] },
    { mimeType: 'image/gif', extensions: ['gif'] },
    { mimeType: 'image/webp', extensions: ['webp'] },
    { mimeType: 'text/plain', extensions: ['txt'] },
    { mimeType: 'text/csv', extensions: ['csv'] },
  ],
};

const document = (
  id: string,
  title: string,
  fileName: string,
  mimeType: string,
  sizeBytes: number,
) => ({
  id,
  title,
  fileName,
  description: '',
  mimeType,
  sizeBytes,
  level: 'delete',
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: lina,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: lina,
  tags: [],
  folder: null,
});

const threeDocuments = [
  document('d3', 'Invoice 1042', 'scan_0042.pdf', 'application/pdf', 1_258_291),
  document(
    'd2',
    'Q3 expenses',
    'Q3 expenses.xlsx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    90_112,
  ),
  document('d1', 'notes', 'notes.txt', 'text/plain', 512),
];

/**
 * Whether the page hands its documents list the right to edit details: the panel opens in the
 * browser only, so its edit controls show nowhere in the server's HTML but this.
 */
function offersEditing(html: string): boolean | undefined {
  const flag = /\\"canEdit\\":(true|false)/.exec(html)?.[1];
  return flag === undefined ? undefined : flag === 'true';
}

/** The text of the first element matching `pattern` (tags stripped), or ''. */
function textOf(html: string, pattern: RegExp): string {
  return (pattern.exec(html)?.[1] ?? '')
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('the Documents page at / for a signed-in person', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `/` as the signed-in person while the api lists `items` (then `nextCursor`). */
  /** Opens the top while the api lists `items` as its documents, all it holds. */
  async function openWith(items: object[], nextCursor: string | null = null) {
    api.answer('/api/v1/documents', { status: 200, body: JSON.stringify({ items, nextCursor }) });
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null, topDocumentCount: items.length }),
    });
    const response = await fetch(`${web.url}/`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    return { response, html, main: textOf(html, /<main[^>]*>(.*?)<\/main>/s) };
  }

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answerMe(jane);
    api.answer('/api/v1/uploads/limits', { status: 200, body: JSON.stringify(limits) });
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null, topDocumentCount: 0 }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it('is where sign-in lands: the Documents page, current in the sidebar', async () => {
    const { response, html } = await openWith(threeDocuments);
    const sidebar = textOf(html, /<aside[^>]*>(.*?)<\/aside>/s);

    expect(response.status).toBe(200);
    expect(html).toContain('<title>Documents · PaperStack</title>');
    expect(textOf(html, /<a[^>]*aria-current="page"[^>]*>(.*?)<\/a>/s)).toBe('Documents');
    for (const place of ['Inbox', 'Recent', 'Starred']) {
      expect(sidebar).toContain(`${place} Soon`);
    }
    expect(sidebar).not.toContain('Trash');
    expect(html).toMatch(/<a(?=[^>]*href="\/settings\/organization")[^>]*>.*?Settings/s);
    expect(sidebar).not.toContain('Home');
    expect(sidebar).not.toContain('New');
  });

  it('shows the organization, the search box and the avatar with initials in the top bar, and the filter above the list', async () => {
    const { html } = await openWith(threeDocuments);
    const header = textOf(html, /<header[^>]*>(.*?)<\/header>/s);

    expect(header).toContain('PaperStack');
    expect(header).toContain('Acme Inc.');
    expect(header).not.toContain('Search arrives in a later version');
    expect(/<header[^>]*>(.*?)<\/header>/s.exec(html)?.[1]).toMatch(
      /<input[^>]*type="search"[^>]*aria-label="Search documents"/,
    );
    expect(/<header[^>]*>(.*?)<\/header>/s.exec(html)?.[1]).not.toContain('Filter by tag or field');
    expect(/<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1]).toMatch(
      /<input[^>]*aria-label="Filter by tag or field"/,
    );
    expect(html).toMatch(/<button[^>]*aria-label="User menu for Jane Müller[^"]*"[^>]*>.*?JM/s);
  });

  it('asks the api for the list as the visitor', async () => {
    await openWith(threeDocuments);
    const asked = api.received.filter(({ url }) => url.startsWith('/api/v1/documents?')).at(-1);

    expect(asked?.method).toBe('GET');
    expect(asked?.headers.cookie).toBe(api.cookie);
  });

  it('lists the documents in the order the api gives (newest first) with the right columns', async () => {
    const { html, main } = await openWith(threeDocuments);
    const head = textOf(html, /<div[^>]*role="row"[^>]*data-head[^>]*>(.*?)<\/div>\s*<div/s);
    const rows = [...html.matchAll(/<div[^>]*role="row"[^>]*data-document="(\w+)"/g)];

    expect(main).toContain('Documents');
    expect(main).toContain('3 documents');
    expect(head).toBe('Title Type Size Uploaded by Uploaded ↓ Download');
    expect(rows.map((row) => row[1])).toEqual(['d3', 'd2', 'd1']);
    expect(main).toContain('Invoice 1042 PDF · 1.2 MB · Lina Park PDF 1.2 MB LP Lina Park');
    expect(main).toContain('Q3 expenses Excel · 88 KB · Lina Park Excel 88 KB LP Lina Park');
    expect(main).toContain('notes File · 512 B · Lina Park File 512 B LP Lina Park');
    expect(main).not.toContain('scan_0042.pdf');
    expect(html).toContain('dateTime="2026-10-09T16:21:00.000Z"');
    expect(main).not.toContain('Upload your first document');
  });

  it("shows each document's tags as chips under its title, and nothing when it has none", async () => {
    const tagged = {
      ...document('d4', 'Lease', 'lease.pdf', 'application/pdf', 2048),
      tags: [
        { id: 't1', name: 'Acme', color: 'blue' },
        { id: 't2', name: 'Invoice', color: 'green' },
      ],
    };
    const { html } = await openWith([tagged, ...threeDocuments]);
    const rows = [
      ...html.matchAll(
        /<div[^>]*role="row"[^>]*data-document="(\w+)".*?(?=<div[^>]*role="row"|<\/main>)/gs,
      ),
    ];
    const chips = rows.map(([row, id]) => ({
      id,
      chips: [...row.matchAll(/<span title="([^"]*)" class="[^"]*rounded-full/g)].map(
        (chip) => chip[1],
      ),
    }));

    expect(chips).toEqual([
      // Every chip twice: the line, and its invisible copy that is measured to see what fits.
      { id: 'd4', chips: ['Acme', 'Invoice', 'Acme', 'Invoice'] },
      { id: 'd3', chips: [] },
      { id: 'd2', chips: [] },
      { id: 'd1', chips: [] },
    ]);
  });

  it('ends every row with a link that downloads its file', async () => {
    const { html } = await openWith(threeDocuments);
    const rows = [
      ...html.matchAll(
        /<div[^>]*role="row"[^>]*data-document="(\w+)".*?(?=<div[^>]*role="row"|<\/main>)/gs,
      ),
    ];
    const links = rows.map(([row, id]) => {
      // The row's download link, not its first: the title before it links to the document page.
      const link = /<a(?=[^>]*href="[^"]*\/download")[^>]*>/.exec(row)?.[0] ?? '';
      const attribute = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(link)?.[1];
      return {
        id,
        href: attribute('href'),
        download: /\sdownload(?:=""|\s|>)/.test(link),
        label: attribute('aria-label'),
        title: attribute('title'),
      };
    });

    expect(links).toEqual([
      {
        id: 'd3',
        href: '/api/v1/documents/d3/download',
        download: true,
        label: 'Download Invoice 1042',
        title: 'Download',
      },
      {
        id: 'd2',
        href: '/api/v1/documents/d2/download',
        download: true,
        label: 'Download Q3 expenses',
        title: 'Download',
      },
      {
        id: 'd1',
        href: '/api/v1/documents/d1/download',
        download: true,
        label: 'Download notes',
        title: 'Download',
      },
    ]);
  });

  it('offers Show more only while the api has a next page', async () => {
    const more = await openWith(threeDocuments, 'next-page');
    const last = await openWith(threeDocuments);

    expect(more.main).toContain('Show more');
    expect(last.main).not.toContain('Show more');
  });

  it('shows a new organization the upload box with the install’s limits instead of a table', async () => {
    const { html, main } = await openWith([]);

    expect(main).toContain('Nothing here yet');
    expect(main).toContain('Upload your first document');
    expect(main).toContain('PDF, JPG, PNG, GIF, WEBP and 2 more · up to 100 MB');
    expect(html).not.toContain('role="row"');
    expect(main).not.toContain('Show more');
  });

  it('lets the file picker offer only the allowed types', async () => {
    const { html } = await openWith([]);

    expect(html).toMatch(
      /<input[^>]*type="file"[^>]*accept="\.pdf,application\/pdf,\.jpg,\.jpeg,image\/jpeg,\.png,image\/png,\.gif,image\/gif,\.webp,image\/webp,\.txt,text\/plain,\.csv,text\/csv"/,
    );
  });

  describe('when the install allows any file', () => {
    beforeAll(() => {
      api.answer('/api/v1/uploads/limits', {
        status: 200,
        body: JSON.stringify({ ...limits, allowedTypes: null }),
      });
    });

    afterAll(() => {
      api.answer('/api/v1/uploads/limits', { status: 200, body: JSON.stringify(limits) });
    });

    it('says any file may be uploaded and leaves the picker open to every type', async () => {
      const { html, main } = await openWith([]);

      expect(main).toContain('Any file · up to 100 MB');
      expect(html).toMatch(/<input[^>]*type="file"/);
      expect(html).not.toMatch(/<input[^>]*type="file"[^>]*accept=/);
    });
  });

  it('lets someone who may edit edit details in the panel', async () => {
    const { html } = await openWith(threeDocuments);

    expect(offersEditing(html)).toBe(true);
  });

  it('gives someone who may edit a box on each row to select it, and no selection bar while nothing is selected', async () => {
    const { html, main } = await openWith(threeDocuments);

    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*aria-label="Select Invoice 1042"/);
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*aria-label="Select notes"/);
    expect(html).not.toContain('Select all loaded');
    expect(main).not.toContain('selected');
    expect(main).toContain('Uploaded by');
  });

  it('offers Upload to Documents, the round + button and the upload box taking a drop to someone who may upload, saying where uploads land', async () => {
    const { html, main } = await openWith([]);

    expect(main).toContain('Upload to Documents');
    expect(main).toContain('Nothing here yet · uploads land in Documents');
    expect(html).toMatch(/<button[^>]*aria-label="New"/);
    expect(main).toContain('Upload your first documents');
    expect(main).toContain('Drop files here, or click to choose · PDF, JPG');
    expect(main).not.toContain('No documents yet');
  });

  it('hints that files may be dropped on the list', async () => {
    const { main } = await openWith(threeDocuments);

    expect(main).toContain('or drop files on this page');
    expect(main).not.toContain('Drop files here to add them to Documents');
  });

  it('lets the picker take many files at once, and shows no upload panel at first load', async () => {
    const { html } = await openWith(threeDocuments);

    expect(html).toMatch(/<input[^>]*type="file"[^>]*multiple=""/);
    expect(html).not.toMatch(/<input[^>]*type="file"[^>]*capture/);
    expect(html).not.toContain('aria-label="Uploads"');
  });

  describe('for someone who may not upload', () => {
    beforeAll(() => {
      api.answerMe(janeAsViewer);
    });

    afterAll(() => {
      api.answerMe(jane);
    });

    it('leaves out Upload to, where uploads land, the round + button, the picker, the drop hint and the upload panel', async () => {
      const { html, main } = await openWith(threeDocuments);

      expect(main).not.toContain('Upload to');
      expect(main).not.toContain('uploads land in');
      expect(html).not.toMatch(/aria-label="New"/);
      expect(html).not.toMatch(/<input[^>]*type="file"/);
      expect(html).not.toContain('aria-label="Uploads"');
      expect(main).not.toMatch(/drop files/i);
      expect(main).toContain('3 documents');
    });

    it('gives a box on each row to pick documents to export, and no selection bar while nothing is selected', async () => {
      const { html } = await openWith(threeDocuments);

      expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*aria-label="Select Invoice 1042"/);
      expect(html).not.toContain('Select all loaded');
    });

    it('greys a deactivated uploader in the Uploaded by column, with "Deactivated" on hover', async () => {
      const gone = { ...threeDocuments[0], createdBy: { ...lina, deactivated: true } };
      const { html } = await openWith([gone]);
      const cell = /<div role="cell"[^>]*>(<span[^>]*title="Deactivated".*?)<\/div>/s.exec(
        html,
      )?.[1];

      expect(textOf(cell ?? '', /(.*)/s)).toBe('LP Lina Park');
      expect(cell).toMatch(/grayscale/);
      expect(textOf(html, /<main[^>]*>(.*?)<\/main>/s)).not.toContain('Deactivated');
    });

    it('still offers each row’s eye button, to preview its file', async () => {
      const { html } = await openWith(threeDocuments);

      expect(html).toContain('aria-label="Preview Invoice 1042"');
    });

    it('gives the details panel no edit controls', async () => {
      const { html } = await openWith(threeDocuments);

      expect(offersEditing(html)).toBe(false);
    });

    it('shows a plain "No documents yet" note instead of the upload box', async () => {
      const { html, main } = await openWith([]);

      expect(main).toContain('No documents yet');
      expect(main).toContain('Documents your team uploads will show here.');
      expect(main).not.toContain('Upload your first document');
      expect(main).not.toContain('Upload to');
      expect(main).not.toMatch(/drop files/i);
      expect(html).not.toMatch(/<button[^>]*>[^<]*<svg[^>]*lucide-upload/);
    });
  });

  it('sends the person to sign-in when their session ended while the list loaded', async () => {
    api.answer('/api/v1/documents', {
      status: 401,
      body: JSON.stringify({ code: 'not_signed_in' }),
    });
    const response = await fetch(`${web.url}/`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe('/sign-in?expired=1');
  });

  it('welcomes someone who just joined above the list while the marker is in the address', async () => {
    api.answer('/api/v1/documents', {
      status: 200,
      body: JSON.stringify({ items: threeDocuments, nextCursor: null }),
    });
    const open = async (address: string) => {
      const response = await fetch(`${web.url}${address}`, {
        headers: { cookie: api.cookie },
      });
      return textOf(await response.text(), /<main[^>]*>(.*?)<\/main>/s);
    };
    const welcome = 'These are your team&#x27;s documents. Next time, sign in with jane@acme.com .';

    const marked = await open('/?welcome=1');
    expect(marked).toContain(welcome);
    expect(marked.indexOf('Welcome to the team')).toBeLessThan(marked.indexOf('Invoice 1042'));
    expect(await open('/')).not.toContain('Welcome to the team');
  });

  describe('opened from a link to a document’s details panel', () => {
    const contractId = '0199a3b2-7c1e-7f00-8a00-000000000007';
    const contract = document(
      contractId,
      'Lease contract 2019',
      'lease.pdf',
      'application/pdf',
      2048,
    );
    const unavailable = 'This document isn&#x27;t available. It may have been deleted.';

    /** Opens `address` as the signed-in person while the api lists the three documents. */
    async function open(address: string) {
      api.answer('/api/v1/documents', {
        status: 200,
        body: JSON.stringify({ items: threeDocuments, nextCursor: 'next-page' }),
      });
      const response = await fetch(`${web.url}${address}`, {
        headers: { cookie: api.cookie },
        redirect: 'manual',
      });
      const html = await response.text();
      return { response, html, main: textOf(html, /<main[^>]*>(.*?)<\/main>/s) };
    }

    /** The one-document requests the fake api received so far. */
    const oneDocumentAsks = () =>
      api.received.filter(({ url }) => url.startsWith('/api/v1/documents/'));

    it('asks the api for that one document as the visitor and opens its panel, though it isn’t in the loaded page', async () => {
      api.answer(`/api/v1/documents/${contractId}`, {
        status: 200,
        body: JSON.stringify(contract),
      });
      const { response, html, main } = await open(`/?document=${contractId}`);
      const asked = oneDocumentAsks().at(-1);

      expect(response.status).toBe(200);
      expect(asked?.url).toBe(`/api/v1/documents/${contractId}`);
      expect(asked?.headers.cookie).toBe(api.cookie);
      expect(html).toContain('Lease contract 2019');
      expect(main).not.toContain('Lease contract 2019');
      expect(main).toContain('Invoice 1042');
      expect(main).not.toContain(unavailable);
    });

    it('shows one calm note above the list when the document is gone or unknown', async () => {
      api.answer(`/api/v1/documents/${contractId}`, {
        status: 404,
        body: JSON.stringify({ code: 'document_not_found' }),
      });
      const { response, main } = await open(`/?document=${contractId}`);

      expect(response.status).toBe(200);
      expect(main).toContain(unavailable);
      expect(main.indexOf(unavailable)).toBeLessThan(main.indexOf('Invoice 1042'));
    });

    it('shows the same note for a malformed id, without asking the api', async () => {
      const before = oneDocumentAsks().length;
      const { main } = await open('/?document=..%2F..%2Fsetup');

      expect(main).toContain(unavailable);
      expect(oneDocumentAsks()).toHaveLength(before);
    });

    it('opens no panel and asks nothing without the link', async () => {
      const before = oneDocumentAsks().length;
      const { main } = await open('/');

      expect(main).not.toContain(unavailable);
      expect(oneDocumentAsks()).toHaveLength(before);
    });

    it('keeps the link in sign-in’s next when the session ended meanwhile', async () => {
      api.answer(`/api/v1/documents/${contractId}`, {
        status: 401,
        body: JSON.stringify({ code: 'not_signed_in' }),
      });
      const { response } = await open(`/?document=${contractId}`);

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        `/sign-in?next=%2F%3Fdocument%3D${contractId}&expired=1`,
      );
    });

    it('keeps an open preview, and its older version, in sign-in’s next too', async () => {
      api.answer(`/api/v1/documents/${contractId}`, {
        status: 401,
        body: JSON.stringify({ code: 'not_signed_in' }),
      });
      const { response } = await open(`/?document=${contractId}&preview`);

      expect(response.headers.get('location')).toBe(
        `/sign-in?next=%2F%3Fdocument%3D${contractId}%26preview&expired=1`,
      );
      const older = await open(`/?document=${contractId}&preview=2`);
      expect(older.response.headers.get('location')).toBe(
        `/sign-in?next=%2F%3Fdocument%3D${contractId}%26preview%3D2&expired=1`,
      );
    });
  });

  it('says so when the list could not be loaded', async () => {
    api.answer('/api/v1/documents', { status: 500, body: JSON.stringify({ code: 'internal' }) });
    const response = await fetch(`${web.url}/`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const main = textOf(await response.text(), /<main[^>]*>(.*?)<\/main>/s);

    expect(main).toContain('Your documents could not be loaded');
  });
});
