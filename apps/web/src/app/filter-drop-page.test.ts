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
const lina = { id: 'u2', name: 'Lina Park', deactivated: false };

const id = (end: string) => `0190a1b2-c3d4-7e5f-8a9b-0000000000${end}`;
const invoiceId = id('a1');
const vendorId = id('f1');
const amountId = id('f2');
const departmentId = id('f3');
const reviewerId = id('f4');
const dueId = id('f5');
const goneFieldId = id('f9');
const financeId = id('c1');
const legalId = id('c2');
const goneUserId = id('e9');

const invoice = { id: invoiceId, name: 'Invoice', color: 'green' };
// The field list as it is now: "Finance" was removed from Department, and one field was deleted.
const fields = [
  { id: vendorId, name: 'Vendor', type: 'text', documentCount: 1 },
  { id: amountId, name: 'Amount', type: 'number', documentCount: 1 },
  {
    id: departmentId,
    name: 'Department',
    type: 'select',
    documentCount: 1,
    options: [{ id: legalId, name: 'Legal', color: 'blue', documentCount: 1 }],
  },
  { id: reviewerId, name: 'Reviewer', type: 'user', allowMultiple: true, documentCount: 1 },
  { id: dueId, name: 'Due Date', type: 'date', documentCount: 1 },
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

/** The names of the chosen tags' chips in `html`. */
const tagChipsOf = (html: string) =>
  [...html.matchAll(/aria-label="Remove ([^"]*) from the filter"/g)].map(([, name]) => name);

/** The documents list call's address for the query `parts` (name and value pairs), as sent. */
const listCall = (...parts: [string, string][]) =>
  `/api/v1/documents?${parts.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')}`;

describe('a filter link naming fields, options or users that are gone', () => {
  let api: FakeApi;
  let web: RunningWeb;

  /** Opens `path` as the signed-in user. */
  async function open(path: string) {
    const response = await fetch(`${web.url}${path}`, {
      headers: { cookie: api.cookie },
      redirect: 'manual',
    });
    const html = await response.text();
    const main = /<main[^>]*>(.*?)<\/main>/s.exec(html)?.[1] ?? '';
    return { response, html, main: main.replace(/&#x27;/g, "'") };
  }

  /** The documents list calls since `from`, each as its address. */
  const listsAsked = (from: number) =>
    api.received
      .slice(from)
      .map(({ url }) => url)
      .filter((url) => url.startsWith('/api/v1/documents?'));

  /** Makes the list call for `parts` answer `404` with `body`. */
  const refuse = (parts: [string, string][], body: object) => {
    api.answer(listCall(...parts), { status: 404, body: JSON.stringify(body) });
  };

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

  it("drops a deleted field's condition, asks again and says so, keeping the other chips and tags", async () => {
    const from = api.received.length;
    refuse(
      [
        ['tag', invoiceId],
        ['field', `${goneFieldId}:is:Acme`],
        ['field', `${amountId}:gt:10`],
      ],
      { code: 'field_not_found', fieldIds: [goneFieldId] },
    );

    const { response, html, main } = await open(
      `/?tag=${invoiceId}&field=${goneFieldId}:is:Acme&field=${amountId}:gt:10`,
    );

    expect(response.status).toBe(200);
    expect(listsAsked(from)).toEqual([
      listCall(
        ['tag', invoiceId],
        ['field', `${goneFieldId}:is:Acme`],
        ['field', `${amountId}:gt:10`],
      ),
      listCall(['tag', invoiceId], ['field', `${amountId}:gt:10`]),
    ]);
    expect(main).toContain('A field in this link no longer exists');
    expect(fieldChipsOf(pageOf(html))).toEqual(['Amount more than 10']);
    expect(tagChipsOf(pageOf(html))).toContain('Invoice');
  });

  it('drops a removed option from its condition and keeps the condition while another is left', async () => {
    const from = api.received.length;
    refuse([['field', `${departmentId}:any:${financeId},${legalId}`]], {
      code: 'option_not_found',
      optionIds: [financeId],
    });

    const { html, main } = await open(`/?field=${departmentId}:any:${financeId},${legalId}`);

    expect(listsAsked(from)).toEqual([
      listCall(['field', `${departmentId}:any:${financeId},${legalId}`]),
      listCall(['field', `${departmentId}:any:${legalId}`]),
    ]);
    expect(main).toContain('An option in this link was removed from Department');
    expect(fieldChipsOf(pageOf(html))).toEqual(['Department is Legal']);
  });

  it('drops the condition when its last option is removed', async () => {
    const from = api.received.length;
    refuse(
      [
        ['field', `${departmentId}:any:${financeId}`],
        ['field', `${vendorId}:filled`],
      ],
      { code: 'option_not_found', optionIds: [financeId] },
    );

    const { html, main } = await open(
      `/?field=${departmentId}:any:${financeId}&field=${vendorId}:filled`,
    );

    expect(listsAsked(from)).toEqual([
      listCall(['field', `${departmentId}:any:${financeId}`], ['field', `${vendorId}:filled`]),
      listCall(['field', `${vendorId}:filled`]),
    ]);
    expect(main).toContain('An option in this link was removed from Department');
    expect(fieldChipsOf(pageOf(html))).toEqual(['Vendor has a value']);
  });

  it('drops an unknown user from their condition the same way', async () => {
    const from = api.received.length;
    refuse([['field', `${reviewerId}:any:me,${goneUserId}`]], {
      code: 'user_not_found',
      userIds: [goneUserId],
    });
    refuse(
      [
        ['tag', invoiceId],
        ['field', `${reviewerId}:all:${goneUserId}`],
      ],
      { code: 'user_not_found', userIds: [goneUserId] },
    );

    const kept = await open(`/?field=${reviewerId}:any:me,${goneUserId}`);
    const emptied = await open(`/?field=${reviewerId}:all:${goneUserId}&tag=${invoiceId}`);

    expect(listsAsked(from)).toEqual([
      listCall(['field', `${reviewerId}:any:me,${goneUserId}`]),
      listCall(['field', `${reviewerId}:any:me`]),
      listCall(['tag', invoiceId], ['field', `${reviewerId}:all:${goneUserId}`]),
      listCall(['tag', invoiceId]),
    ]);
    expect(kept.main).toContain('A teammate in this link is no longer in this organization');
    expect(fieldChipsOf(pageOf(kept.html))).toEqual(['Reviewer has me']);
    expect(fieldChipsOf(pageOf(emptied.html))).toEqual([]);
    expect(tagChipsOf(pageOf(emptied.html))).toContain('Invoice');
  });

  it('keeps dropping and asking over several rounds, and says everything it dropped', async () => {
    const from = api.received.length;
    refuse(
      [
        ['field', `${goneFieldId}:empty`],
        ['field', `${departmentId}:any:${financeId},${legalId}`],
      ],
      { code: 'field_not_found', fieldIds: [goneFieldId] },
    );
    refuse([['field', `${departmentId}:any:${financeId},${legalId}`]], {
      code: 'option_not_found',
      optionIds: [financeId],
    });

    const { html, main } = await open(
      `/?field=${goneFieldId}:empty&field=${departmentId}:any:${financeId},${legalId}`,
    );

    expect(listsAsked(from)).toHaveLength(3);
    expect(listsAsked(from).at(-1)).toBe(listCall(['field', `${departmentId}:any:${legalId}`]));
    expect(main).toContain(
      'A field in this link no longer exists; an option in this link was removed from Department',
    );
    expect(fieldChipsOf(pageOf(html))).toEqual(['Department is Legal']);
  });

  it("leaves out conditions that don't fit their field's type before asking, and says so", async () => {
    const from = api.received.length;

    const { response, html, main } = await open(
      `/?tag=${invoiceId}&field=${dueId}:on:2026-02-30&field=${amountId}:is:abc&field=${vendorId}:lt:5&field=${departmentId}:any:${legalId}`,
    );

    expect(response.status).toBe(200);
    expect(listsAsked(from)).toEqual([
      listCall(['tag', invoiceId], ['field', `${departmentId}:any:${legalId}`]),
    ]);
    expect(main).toContain(
      "The conditions on 'Due Date', 'Amount' and 'Vendor' couldn't be read, so they were left out",
    );
    expect(fieldChipsOf(pageOf(html))).toEqual(['Department is Legal']);
    expect(tagChipsOf(pageOf(html))).toContain('Invoice');
  });

  it('drops a condition the api still refuses as unreadable, asks again and says so', async () => {
    const from = api.received.length;
    api.answer(listCall(['field', `${amountId}:gt:10`], ['field', `${vendorId}:is:Acme`]), {
      status: 400,
      body: JSON.stringify({
        code: 'validation_failed',
        errors: [{ field: 'field', message: 'Vendor: Must be at most 2 characters.' }],
      }),
    });

    const { response, html, main } = await open(
      `/?field=${amountId}:gt:10&field=${vendorId}:is:Acme`,
    );

    expect(response.status).toBe(200);
    expect(listsAsked(from)).toEqual([
      listCall(['field', `${amountId}:gt:10`], ['field', `${vendorId}:is:Acme`]),
      listCall(['field', `${amountId}:gt:10`]),
    ]);
    expect(main).toContain("The condition on 'Vendor' couldn't be read, so it was left out");
    expect(fieldChipsOf(pageOf(html))).toEqual(['Amount more than 10']);
  });
});
