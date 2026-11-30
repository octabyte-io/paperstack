import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeApi } from '../testing/fake-api';
import { type RunningWeb, startWeb } from '../testing/start-web';

const jane = {
  user: { id: 'u1', name: 'Jane Müller', email: 'jane@acme.com', emailVerified: true },
  membership: { id: 'm1', organizationId: 'o1', role: 'owner' },
  organization: { id: 'o1', name: 'Acme Inc.', logoUrl: null },
  can: ['documents.view', 'documents.download', 'documents.upload', 'documents.edit'],
};

const limits = { maxSizeBytes: 100 * 1024 * 1024, allowedTypes: null };
const lina = { id: 'u2', name: 'Lina Park', email: 'lina@example.com', deactivated: false };

const clientsId = '0190a1b2-c3d4-7e5f-8a9b-000000000001';
const invoiceId = '0190a1b2-c3d4-7e5f-8a9b-0000000000a1';
const vendorId = '0190a1b2-c3d4-7e5f-8a9b-0000000000f1';
const amountId = '0190a1b2-c3d4-7e5f-8a9b-0000000000f2';
const reviewerId = '0190a1b2-c3d4-7e5f-8a9b-0000000000f3';
const tom = { id: 'u3', name: 'Tom Reed', email: 'tom@example.com', deactivated: true };

const invoice = { id: invoiceId, name: 'Invoice', color: 'green' };
const fields = [
  { id: vendorId, name: 'Vendor', type: 'text', documentCount: 1 },
  { id: amountId, name: 'Amount', type: 'number', documentCount: 1 },
  { id: reviewerId, name: 'Reviewer', type: 'user', allowMultiple: false, documentCount: 1 },
];

const lease = {
  id: 'd1',
  title: 'Lease',
  fileName: 'Lease.pdf',
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 1024,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: lina,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: lina,
  tags: [invoice],
  folder: null,
  values: [],
};

/** The page's html under the top bar, where the filter field sits above the list. */
const pageOf = (html: string) => /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '';

/** The words on the grey field chips in `html`. */
const fieldChipsOf = (html: string) =>
  [...html.matchAll(/<span title="([^"]*)" data-field-chip=/g)].map(([, text]) =>
    String(text).replace(/&#x27;/g, "'"),
  );

describe('the documents list filtered by field conditions in the address', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in user, with `cookie` added to the session's. */
  async function open(path: string, cookie = '') {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: `${api.cookie}${cookie}` },
      redirect: 'manual',
    });
    return { response, html: await response.text() };
  }

  /** The documents list calls since `from`, each as its query's name and value pairs. */
  const listsAsked = (from: number) =>
    api.received
      .slice(from)
      .filter(({ url }) => url.startsWith('/api/v1/documents?'))
      .map(({ url }) => [...new URL(url, 'http://fake').searchParams]);

  beforeAll(async () => {
    api = await FakeApi.start();
    api.setupDone(true);
    api.answer('/api/v1/uploads/limits', { status: 200, body: JSON.stringify(limits) });
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null, topDocumentCount: 0 }),
    });
    api.answer('/api/v1/fields', { status: 200, body: JSON.stringify({ items: fields }) });
    api.answer('/api/v1/documents', {
      status: 200,
      body: JSON.stringify({ items: [lease], nextCursor: null }),
    });
    web = await startWeb({ API_INTERNAL_URL: api.url });
  });

  beforeEach(() => {
    api.answerMe(jane);
  });

  afterAll(async () => {
    await web.stop();
    await api.stop();
  });

  it("asks for the whole list with the address's field conditions and tags, and the viewer's time zone", async () => {
    const from = api.received.length;

    await open(
      `/?tag=${invoiceId}&field=${amountId}:between:1000,5000&field=${vendorId}:is:Acme:%20North,%20South`,
      '; paperstack_tz=Asia%2FKarachi',
    );

    expect(listsAsked(from)).toEqual([
      [
        ['tag', invoiceId],
        ['field', `${amountId}:between:1000,5000`],
        ['field', `${vendorId}:is:Acme: North, South`],
        ['tz', 'Asia/Karachi'],
      ],
    ]);
  });

  it('asks inside the open folder with the conditions', async () => {
    api.answer('/api/v1/folders', {
      status: 200,
      body: JSON.stringify({
        items: [
          {
            id: clientsId,
            parentId: null,
            name: 'Clients',
            limited: false,
            documentCount: 1,
            createdAt: '2026-10-09T16:21:00.000Z',
            updatedAt: '2026-10-09T16:21:00.000Z',
          },
        ],
        nextCursor: null,
        topDocumentCount: 0,
      }),
    });
    const from = api.received.length;

    await open(`/folders/${clientsId}?field=${vendorId}:filled`);

    expect(listsAsked(from)).toEqual([
      [
        ['folder', clientsId],
        ['field', `${vendorId}:filled`],
      ],
    ]);
  });

  it('offers the folder’s filter in search across all folders, by names, and nothing unfiltered', async () => {
    const { html } = await open(`/folders/${clientsId}?field=${vendorId}:is:Acme%20North`);
    const { html: unfiltered } = await open(`/folders/${clientsId}`);

    const link = /<a [^>]*href="([^"]*)"[^>]*>(?:(?!<\/a>).)*Open in search \(all folders\)/s.exec(
      pageOf(html),
    );
    expect(link?.[1]).toBe(`/search?q=${encodeURIComponent('Vendor:="Acme North"')}`);
    expect(pageOf(unfiltered)).not.toContain('Open in search');
  });

  it('sends no tz before the browser has kept its zone, and none the platform does not know', async () => {
    const from = api.received.length;

    await open(`/?field=${vendorId}:empty`);
    await open(`/?field=${vendorId}:empty`, '; paperstack_tz=Mars%2FOlympus');

    expect(listsAsked(from)).toEqual([
      [['field', `${vendorId}:empty`]],
      [['field', `${vendorId}:empty`]],
    ]);
  });

  it('shows each condition as a grey chip in the filter field, naming the field from the field list', async () => {
    const { html } = await open(
      `/?tag=${invoiceId}&field=${amountId}:between:1000,5000&field=${vendorId}:empty`,
    );

    expect(fieldChipsOf(pageOf(html))).toEqual([
      'Amount between 1,000 and 5,000',
      'Vendor is empty',
    ]);
    expect(pageOf(html)).toMatch(/<button[^>]*aria-label="Clear the filter"/);
  });

  it('names the users a condition names from the user list, deactivated ones too', async () => {
    api.answer('/api/v1/users', {
      status: 200,
      body: JSON.stringify({ items: [lina, tom], nextCursor: null }),
    });
    const from = api.received.length;

    const { html } = await open(`/?field=${reviewerId}:any:me,${lina.id},${tom.id}`);

    expect(fieldChipsOf(pageOf(html))).toEqual(['Reviewer is me, Lina Park or Tom Reed']);
    expect(pageOf(html)).toMatch(/<span title="Deactivated" class="text-ink-3">Tom Reed/);
    expect(
      api.received
        .slice(from)
        .filter(({ url }) => url.startsWith('/api/v1/users'))
        .map(({ url }) => url),
    ).toEqual(['/api/v1/users?deactivated=include']);
  });

  it('hands the filter field the field list before any condition, so typing can offer fields', async () => {
    const { html } = await open('/');

    expect(fieldChipsOf(pageOf(html))).toEqual([]);
    // The page's data for the filter field carries every field, by id.
    for (const { id } of fields) expect(html).toContain(id);
  });

  it('asks for no users when the conditions name only me', async () => {
    const from = api.received.length;

    const { html } = await open(`/?field=${reviewerId}:any:me`);

    expect(fieldChipsOf(pageOf(html))).toEqual(['Reviewer is me']);
    expect(api.received.slice(from).some(({ url }) => url.startsWith('/api/v1/users'))).toBe(false);
  });

  it('opens a hand-edited junk address without the parts it cannot read', async () => {
    const from = api.received.length;

    const { response, html } = await open(
      `/?field=junk&field=${vendorId}:sounds:x&field=${amountId}:gt:10&field=%E0%A4`,
    );

    expect(response.status).toBe(200);
    expect(listsAsked(from)).toEqual([[['field', `${amountId}:gt:10`]]]);
    expect(fieldChipsOf(pageOf(html))).toEqual(['Amount more than 10']);
  });

  it('keeps the tags, then 5 conditions at most, and says the rest were left out', async () => {
    const from = api.received.length;
    const ids = Array.from(
      { length: 6 },
      (_, n) => `0190a1b2-c3d4-7e5f-8a9b-0000000002${String(n).padStart(2, '0')}`,
    );

    const { html } = await open(`/?${ids.map((id) => `field=${id}:filled`).join('&')}`);

    expect(listsAsked(from)).toEqual([ids.slice(0, 5).map((id) => ['field', `${id}:filled`])]);
    expect(html).toContain(
      'A filter can have at most 5 field conditions, and 10 tags and field conditions together, so the rest of this link was left out',
    );
  });

  it('says "No documents match these filters" with Clear filters when nothing matches', async () => {
    api.answer(`/api/v1/documents?field=${vendorId}%3Ais%3ANobody`, {
      status: 200,
      body: JSON.stringify({ items: [], nextCursor: null }),
    });

    const { html } = await open(`/?field=${vendorId}:is:Nobody`);
    const main = /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '';

    expect(main).toContain('No documents match these filters');
    expect(main).toMatch(/<button[^>]*>Clear filters<\/button>/);
  });
});
