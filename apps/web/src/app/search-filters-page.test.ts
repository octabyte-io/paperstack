import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

/** Jane as a Viewer: anyone who can search may use the filter buttons. */
const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'viewer' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: ['documents.view', 'documents.download'],
};

const tags = [
  { id: 't1', name: 'Paid', color: 'green', documentCount: 2, createdAt: '2026-10-09T16:21:00Z' },
  { id: 't2', name: 'Tax', color: 'blue', documentCount: 1, createdAt: '2026-10-09T16:21:00Z' },
  { id: 't3', name: 'Größe ✓', color: 'red', documentCount: 1, createdAt: '2026-10-09T16:21:00Z' },
];

const customer = { id: 'f1', name: 'Customer', type: 'text', documentCount: 1 };
const dueDate = { id: 'f2', name: 'Due date', type: 'date', documentCount: 1 };

/** The organization's users: Jane herself, and two teammates. */
const users = [
  { id: 'u1', name: 'Jane Müller', email: 'jane@example.com', deactivated: false },
  { id: 'u2', name: 'Lina Park', email: 'lina@example.com', deactivated: false },
  { id: 'u3', name: 'Sara Khan', email: 'sara@example.com', deactivated: false },
];

const invoice = {
  id: 'd1',
  title: 'Invoice A',
  fileName: 'Invoice A.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 2048,
  versionNumber: 1,
  thumbnailUrl: null,
  thumbnailPending: false,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: { id: 'u2', name: 'Lina Park', deactivated: false },
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: { id: 'u2', name: 'Lina Park', deactivated: false },
  tags: [],
  folder: null,
  values: [],
};

/** The visible text of some HTML: tags stripped, entities read, spaces collapsed. */
function textOf(html: string): string {
  return html
    .replace(/<!-- -->/g, '')
    .replace(/<script[^>]*>.*?<\/script>/gs, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The filter row as the page settled on it: the last one written, once the tags loaded (the row
 * shown while they load comes first).
 */
function filterRowOf(html: string): string {
  const start = html.lastIndexOf('<div role="group" aria-label="Filters"');
  if (start === -1) return '';
  let depth = 0;
  for (const tag of html.slice(start).matchAll(/<(\/?)div\b/g)) {
    depth += tag[1] === '/' ? -1 : 1;
    if (depth === 0) return html.slice(start, start + tag.index);
  }
  return '';
}

/** The filter row's buttons: their text and whether they look active. */
function buttonsOf(html: string): { text: string; active: boolean }[] {
  return [...filterRowOf(html).matchAll(/<button([^>]*)>(.*?)<\/button>/gs)].map((button) => ({
    text: textOf(button[2] ?? ''),
    active: (button[1] ?? '').includes('data-active="true"'),
  }));
}

describe('the filter buttons on the Results page', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `/search?q=<words>` as the signed-in person; read whole (results stream in). */
  async function search(words: string) {
    const response = await fetch(`${web.url}/search?q=${encodeURIComponent(words)}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    return { response, html: await response.text() };
  }

  /** Makes the search for `words` answer `items`. */
  const answerResults = (words: string, items: object[]) => {
    api.answer(`/api/v1/search?q=${encodeURIComponent(words)}`, {
      status: 200,
      body: JSON.stringify({ items, nextCursor: null, words: [] }),
    });
  };

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null, topDocumentCount: 0 }),
    });
    api.answer('/api/v1/uploads/limits', {
      status: 200,
      body: JSON.stringify({ maxSizeBytes: 1024, allowedTypes: [] }),
    });
    api.answer('/api/v1/tags', {
      status: 200,
      body: JSON.stringify({ items: tags, nextCursor: null }),
    });
    api.answer('/api/v1/fields', {
      status: 200,
      body: JSON.stringify({ items: [customer, dueDate] }),
    });
    api.answer('/api/v1/users', {
      status: 200,
      body: JSON.stringify({ items: users, nextCursor: null }),
    });
    api.answer('/api/v1/documents', {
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

  it.each([
    ['invoice', 'Tags', false],
    ['invoice TAG:PAID', 'Tags: Paid', true],
    ['tag:paid invoice tag:tax', 'Tags: Paid +1', true],
  ])('labels the Tags button from the address: %j is %j', async (words, label, active) => {
    answerResults(words, [invoice]);
    const { response, html } = await search(words);

    expect(response.status).toBe(200);
    expect(buttonsOf(html)[0]).toEqual({ text: label, active });
  });

  it.each([
    ['invoice', 'Fields', false],
    ['invoice CUSTOMER:acme', 'Fields: Customer', true],
    ['customer:acme invoice "due date":<2026-11-01', 'Fields: Customer +1', true],
    ['invoice -customer:acme', 'Fields', true],
  ])('labels the Fields button from the address: %j is %j', async (words, label, active) => {
    answerResults(words, [invoice]);
    const { html } = await search(words);

    expect(buttonsOf(html)[4]).toEqual({ text: label, active });
  });

  it.each([
    ['invoice', 'Type', false, 'Uploaded by', false],
    ['invoice TYPE:PDF by:me', 'Type: PDF', true, 'Uploaded by: Me', true],
    ['type:pdf,word by:ME,SARA@example.com', 'Type: PDF +1', true, 'Uploaded by: Me +1', true],
    ['-type:pdf by:gone@example.com', 'Type', true, 'Uploaded by', true],
  ])(
    'labels the Type and Uploaded by buttons from the address: %j',
    async (words, type, typeActive, by, byActive) => {
      answerResults(words, [invoice]);
      const { html } = await search(words);

      expect(buttonsOf(html).slice(1, 3)).toEqual([
        { text: type, active: typeActive },
        { text: by, active: byActive },
      ]);
    },
  );

  it('offers "Clear filters" only while the words hold a key word', async () => {
    answerResults('invoice', [invoice]);
    answerResults('invoice tag:paid', [invoice]);

    expect(buttonsOf((await search('invoice')).html).map(({ text }) => text)).toEqual([
      'Tags',
      'Type',
      'Uploaded by',
      'Date',
      'Fields',
    ]);
    expect(buttonsOf((await search('invoice tag:paid')).html).map(({ text }) => text)).toEqual([
      'Tags: Paid',
      'Type',
      'Uploaded by',
      'Date',
      'Fields',
      'Clear filters',
    ]);
  });

  it('labels the Date button from the date word of the link', async () => {
    answerResults('invoice on:2025-01-05', [invoice]);
    const { html } = await search('invoice on:2025-01-05');

    expect(buttonsOf(html)[3]).toEqual({ text: 'Date: on 5 Jan 2025', active: true });
  });

  it('keeps a clicked name with spaces and non-English letters exactly through a reload', async () => {
    const words = 'invoice tag:"Größe ✓"';
    answerResults(words, [invoice]);
    const { html } = await search(words);

    expect(buttonsOf(html)[0]).toEqual({ text: 'Tags: Größe ✓', active: true });
    expect(html).toContain('value="invoice tag:&quot;Größe ✓&quot;"');
  });

  it('ticks nothing for a deleted tag in a link, looks active, and shows the mistake card', async () => {
    const words = 'invoice tag:gone';
    api.answer(`/api/v1/search?q=${encodeURIComponent(words)}`, {
      status: 400,
      body: JSON.stringify({
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        code: 'search_words_not_understood',
        problems: [
          {
            word: 'tag:gone',
            start: 8,
            end: 16,
            kind: 'unknown_value',
            key: { kind: 'builtin', name: 'tag' },
          },
        ],
      }),
    });
    const { html } = await search(words);

    expect(buttonsOf(html)[0]).toEqual({ text: 'Tags', active: true });
    expect(textOf(html)).toContain('No tag called “gone”.');
  });

  it('offers "Clear filters" on the no results note when the words hold a key word', async () => {
    answerResults('zebra tag:paid', []);
    const { html } = await search('zebra tag:paid');
    const text = textOf(html.slice(html.indexOf('No documents match these search words.')));

    expect(text).toContain('Clear filters');
  });

  it('is on the search page only: the Documents page has no filter buttons', async () => {
    const response = await fetch(`${web.url}/`, { headers: { cookie: api.cookie } });

    expect(await response.text()).not.toContain('aria-label="Filters"');
  });
});
