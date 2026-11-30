import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import {
  bulkChips,
  bulkHint,
  changeFor,
  createAndAddTag,
  loadPickerTags,
  pickerChoices,
  runBulkChange,
  saveBulkTags,
  shownAtOnce,
} from './bulk-tags';
import { type Document, withEdited } from './document-list';
import { matchesFilter, withoutUnmatched } from './tag-filter';
import type { paths } from './lib/api/schema.gen';
import type { DocumentTag } from './tag-line';

const lina = { id: 'u2', name: 'Lina Park', deactivated: false };

const acme = { id: 't1', name: 'Acme', color: 'blue' } as const;
const invoice = { id: 't2', name: 'Invoice', color: 'green' } as const;
const tax = { id: 't3', name: 'Tax', color: 'red' } as const;

const documentWith = (id: string, tags: Document['tags']): Document => ({
  id,
  title: `Document ${id}`,
  fileName: `${id}.pdf`,
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 1024,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: lina,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: lina,
  tags,
  folder: null,
  values: [],
});

describe('the chips of the bulk tag picker', () => {
  const selected = [
    documentWith('d1', [acme, invoice]),
    documentWith('d2', [invoice]),
    documentWith('d3', [invoice, tax]),
  ];

  it('shows a tag on every selected document as on all, a tag on some with "n/m", and the rest as on none', () => {
    expect(bulkChips([acme, invoice, tax], selected)).toEqual([
      { tag: acme, on: 'some', count: '1/3' },
      { tag: invoice, on: 'all' },
      { tag: tax, on: 'some', count: '1/3' },
    ]);
    expect(bulkChips([acme], [documentWith('d4', [])])).toEqual([{ tag: acme, on: 'none' }]);
  });
});

describe('a click on a chip of the bulk tag picker', () => {
  it('adds a tag on some or none of the selected documents, and removes one on all of them', () => {
    expect(changeFor({ tag: acme, on: 'none' })).toEqual({ kind: 'add', tag: acme });
    expect(changeFor({ tag: acme, on: 'some', count: '4/6' })).toEqual({ kind: 'add', tag: acme });
    expect(changeFor({ tag: acme, on: 'all' })).toEqual({ kind: 'remove', tag: acme });
  });

  it('is explained above the chips for the number selected', () => {
    expect(bulkHint(6)).toBe(
      'Click a tag to put it on all 6. Click a ticked tag to take it off all 6.',
    );
    expect(bulkHint(1)).toBe(
      'Click a tag to put it on this document. Click a ticked tag to take it off.',
    );
  });
});

/** What the fake api was sent: each call's method, path and body. */
interface Sent {
  call: string;
  body: unknown;
}

/** A client whose api answers every call with `status` and `body`, recording what was sent. */
function clientAnswering(status: number, body: unknown, sent: Sent[] = []) {
  return createClient<paths>({
    baseUrl: 'http://paperstack.test',
    fetch: async (request) => {
      sent.push({
        call: `${request.method} ${new URL(request.url).pathname}`,
        body: await request.json(),
      });
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
}

describe('saving a bulk tag change through the api', () => {
  const d2 = documentWith('d2', []);

  it('adds the tag to every selected document with one call, and says so', async () => {
    const sent: Sent[] = [];
    const answer = [documentWith('d1', [acme, invoice]), documentWith('d2', [invoice, tax])];

    expect(
      await saveBulkTags(
        ['d1', 'd2'],
        { kind: 'add', tag: invoice },
        clientAnswering(200, { items: answer }, sent),
      ),
    ).toEqual({ kind: 'saved', documents: answer, note: 'Added Invoice to 2 documents' });
    expect(sent).toEqual([
      { call: 'POST /api/v1/documents/tags', body: { documentIds: ['d1', 'd2'], add: ['t2'] } },
    ]);
  });

  it('removes the tag from every selected document with one call, and says so for one', async () => {
    const sent: Sent[] = [];

    expect(
      await saveBulkTags(
        ['d2'],
        { kind: 'remove', tag: acme },
        clientAnswering(200, { items: [d2] }, sent),
      ),
    ).toEqual({ kind: 'saved', documents: [d2], note: 'Removed Acme from 1 document' });
    expect(sent).toEqual([
      { call: 'POST /api/v1/documents/tags', body: { documentIds: ['d2'], remove: ['t1'] } },
    ]);
  });
});

const problem = (status: number, code: string, more: Record<string, unknown> = {}) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
  ...more,
});

/** A client whose api never answers. */
const unreachable = createClient<paths>({
  baseUrl: 'http://paperstack.test',
  fetch: () => Promise.reject(new TypeError('Failed to fetch')),
});

describe('a bulk tag change the api refuses', () => {
  const adding = { kind: 'add', tag: invoice } as const;
  const trouble = "PaperStack's server had a problem or didn't answer. Try again in a moment.";

  it.each([
    [1, ['d2'], '1 document was removed by someone else'],
    [2, ['d1', 'd3'], '2 documents were removed by someone else'],
  ])(
    'names how many selected documents were removed meanwhile (%i), to drop them',
    async (_, gone, message) => {
      const client = clientAnswering(
        404,
        problem(404, 'document_not_found', { documentIds: gone }),
      );

      expect(await saveBulkTags(['d1', 'd2', 'd3'], adding, client)).toEqual({
        kind: 'failed',
        message,
        gone,
      });
    },
  );

  it.each([
    [1, '1 of the selected documents already has too many to add this.'],
    [2, '2 of the selected documents already have too many to add this.'],
  ])('says how many selected documents are full (%i)', async (full, says) => {
    const documentIds = ['d1', 'd2'].slice(0, full);
    const client = clientAnswering(409, problem(409, 'too_many_tags', { documentIds }));

    expect(await saveBulkTags(['d1', 'd2', 'd3'], adding, client)).toEqual({
      kind: 'failed',
      message: `A document can have at most 50 tags. ${says}`,
      gone: [],
    });
  });

  it.each([
    [
      404,
      problem(404, 'tag_not_found', { tagIds: ['t2'] }),
      "Invoice wasn't added. This tag isn't available any more. It may have been deleted.",
    ],
    [403, problem(403, 'not_allowed'), "Invoice wasn't added. Your role doesn't allow this."],
    [
      403,
      problem(403, 'level_too_low'),
      "Invoice wasn't added. Your level in this folder doesn't allow this.",
    ],
    [500, problem(500, 'internal_error'), `Invoice wasn't added. ${trouble}`],
  ])('says why when the api answers %i', async (status, body, message) => {
    expect(await saveBulkTags(['d1'], adding, clientAnswering(status, body))).toEqual({
      kind: 'failed',
      message,
      gone: [],
    });
  });

  it('says a removal failed when the api never answers', async () => {
    expect(await saveBulkTags(['d1'], { kind: 'remove', tag: tax }, unreachable)).toEqual({
      kind: 'failed',
      message: `Tax wasn't removed. ${trouble}`,
      gone: [],
    });
  });
});

describe('a bulk tag change on the screen', () => {
  const selected = [documentWith('d1', [acme]), documentWith('d2', [])];
  const adding = { kind: 'add', tag: invoice } as const;

  /** A screen that records every list of rows shown and every id dropped from the selection. */
  function recordingScreen() {
    const shown: string[][] = [];
    const dropped: string[][] = [];
    const screen = {
      show: (documents: readonly Document[]) => {
        shown.push(
          documents.map(({ id, tags }) => `${id}:${tags.map((tag) => tag.name).join('+')}`),
        );
      },
      drop: (gone: readonly string[]) => {
        dropped.push([...gone]);
      },
    };
    return { screen, shown, dropped };
  }

  it('shows the change at once, then the documents as the api answered them, with the note', async () => {
    const { screen, shown, dropped } = recordingScreen();
    const answer = [documentWith('d1', [acme, invoice, tax]), documentWith('d2', [invoice])];

    const note = await runBulkChange(
      selected,
      (ids) => saveBulkTags(ids, adding, clientAnswering(200, { items: answer })),
      screen,
      adding,
    );

    expect(shown).toEqual([
      ['d1:Acme+Invoice', 'd2:Invoice'],
      ['d1:Acme+Invoice+Tax', 'd2:Invoice'],
    ]);
    expect(dropped).toEqual([]);
    expect(note).toEqual({ tone: 'success', text: 'Added Invoice to 2 documents' });
  });

  it('puts the rows back as they were when the save fails, and says why', async () => {
    const { screen, shown, dropped } = recordingScreen();

    const note = await runBulkChange(
      selected,
      (ids) => saveBulkTags(ids, adding, unreachable),
      screen,
      adding,
    );

    expect(shown).toEqual([
      ['d1:Acme+Invoice', 'd2:Invoice'],
      ['d1:Acme', 'd2:'],
    ]);
    expect(dropped).toEqual([[]]);
    expect(note.tone).toBe('error');
  });

  it('drops the documents someone else removed from the selection, putting the rows back', async () => {
    const { screen, shown, dropped } = recordingScreen();
    const client = clientAnswering(
      404,
      problem(404, 'document_not_found', { documentIds: ['d2'] }),
    );

    const note = await runBulkChange(
      selected,
      (ids) => saveBulkTags(ids, adding, client),
      screen,
      adding,
    );

    expect(shown.at(-1)).toEqual(['d1:Acme', 'd2:']);
    expect(dropped).toEqual([['d2']]);
    expect(note).toEqual({ tone: 'error', text: '1 document was removed by someone else' });
  });

  it('sends the selected ids, and changes the rows only once answered when nothing shows at once', async () => {
    const { screen, shown } = recordingScreen();
    const sentIds: string[][] = [];

    await runBulkChange(
      selected,
      (ids) => {
        sentIds.push(ids);
        return Promise.resolve({ kind: 'saved', documents: [], note: 'Created Acme' });
      },
      screen,
    );

    expect(sentIds).toEqual([['d1', 'd2']]);
    expect(shown).toEqual([[]]);
  });
});

describe('the selected rows while a bulk tag change is saved', () => {
  it('show an added tag at once in name order, never twice', () => {
    expect(
      shownAtOnce([documentWith('d1', [acme, tax]), documentWith('d2', [invoice])], {
        kind: 'add',
        tag: invoice,
      }),
    ).toEqual([documentWith('d1', [acme, invoice, tax]), documentWith('d2', [invoice])]);
  });

  it('hide a removed tag at once, quietly for a row without it', () => {
    expect(
      shownAtOnce([documentWith('d1', [acme, tax]), documentWith('d2', [])], {
        kind: 'remove',
        tag: acme,
      }),
    ).toEqual([documentWith('d1', [tax]), documentWith('d2', [])]);
  });
});

describe('the tags the bulk tag picker offers', () => {
  const listed = (tag: DocumentTag) => ({
    ...tag,
    documentCount: 3,
    level: 'delete',
    limited: false,
    createdAt: '2026-10-09T16:21:00.000Z',
  });

  it("are every tag of the organization, A to Z, following the list's pages", async () => {
    const asked: string[] = [];
    const client = createClient<paths>({
      baseUrl: 'http://paperstack.test',
      fetch: (request) => {
        const url = new URL(request.url);
        asked.push(url.search);
        const page = url.searchParams.has('cursor')
          ? { items: [listed(tax)], nextCursor: null }
          : { items: [listed(acme), listed(invoice)], nextCursor: 'c1' };
        return Promise.resolve(Response.json(page));
      },
    });

    expect(await loadPickerTags(client)).toEqual({ kind: 'loaded', tags: [acme, invoice, tax] });
    expect(asked).toEqual(['?limit=100', '?limit=100&cursor=c1']);
  });

  it('says how long to wait when the flood limit refused them', async () => {
    const refused = {
      status: 429,
      code: 'rate_limited',
      detail: 'Too many requests. Try again in 7 seconds.',
    };

    const client = createClient<paths>({
      baseUrl: 'http://paperstack.test',
      fetch: () => Promise.resolve(Response.json(refused, { status: 429 })),
    });

    expect(await loadPickerTags(client)).toEqual({
      kind: 'failed',
      message: "Tags couldn't be listed. Too many requests. Try again in 7 seconds.",
    });
  });

  it("says so when they couldn't be listed", async () => {
    expect(await loadPickerTags(unreachable)).toEqual({
      kind: 'failed',
      message:
        "Tags couldn't be listed. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

describe('typing in the bulk tag picker', () => {
  const tags = [acme, invoice, tax];

  it('narrows the chips to the tags whose name holds what is typed, ignoring case', () => {
    expect(pickerChoices(tags, '  IN ', { canCreate: false }).tags).toEqual([invoice]);
    expect(pickerChoices(tags, 'a', { canCreate: true }).tags).toEqual([acme, tax]);
    expect(pickerChoices(tags, '', { canCreate: true })).toEqual({ tags });
  });

  it('offers "Create "X" and add" to someone who may make tags, when no tag has exactly that name', () => {
    expect(pickerChoices(tags, '  Acme   Corp ', { canCreate: true })).toEqual({
      tags: [],
      create: { name: 'Acme Corp', label: 'Create "Acme Corp" and add' },
    });
    expect(pickerChoices(tags, 'inv', { canCreate: true }).create).toEqual({
      name: 'inv',
      label: 'Create "inv" and add',
    });
  });

  it('offers no create choice for an exact name (ignoring case), an empty box, or without the right', () => {
    expect(pickerChoices(tags, 'aCME', { canCreate: true })).toEqual({ tags: [acme] });
    expect(pickerChoices(tags, '   ', { canCreate: true })).toEqual({ tags });
    expect(pickerChoices(tags, 'Acme Corp', { canCreate: false })).toEqual({ tags: [] });
  });
});

/** A client whose api answers each `METHOD /path` from `answers`, recording what was sent. */
function clientRouting(answers: Record<string, [number, unknown]>, sent: Sent[]) {
  return createClient<paths>({
    baseUrl: 'http://paperstack.test',
    fetch: async (request) => {
      const call = `${request.method} ${new URL(request.url).pathname}`;
      sent.push({ call, body: await request.json() });
      const [status, body] = answers[call] ?? [500, problem(500, 'internal_error')];
      return Response.json(body, { status });
    },
  });
}

describe('creating a tag from the bulk tag picker and adding it', () => {
  const made = { ...acme, documentCount: 0, createdAt: '2026-10-09T16:21:00.000Z' };
  const blue = () => 'blue' as const;
  const tagged = [documentWith('d1', [acme]), documentWith('d2', [acme, tax])];

  it('creates the tag, then adds it to every selected document, and says both', async () => {
    const sent: Sent[] = [];
    const client = clientRouting(
      {
        'POST /api/v1/tags': [201, made],
        'POST /api/v1/documents/tags': [200, { items: tagged }],
      },
      sent,
    );

    expect(await createAndAddTag(['d1', 'd2'], ' Acme ', client, blue)).toEqual({
      kind: 'saved',
      documents: tagged,
      note: 'Created Acme and added it to 2 documents',
    });
    expect(sent).toEqual([
      { call: 'POST /api/v1/tags', body: { name: 'Acme', color: 'blue' } },
      { call: 'POST /api/v1/documents/tags', body: { documentIds: ['d1', 'd2'], add: ['t1'] } },
    ]);
  });

  it('says "1 document" for one', async () => {
    const client = clientRouting(
      {
        'POST /api/v1/tags': [201, made],
        'POST /api/v1/documents/tags': [200, { items: tagged.slice(0, 1) }],
      },
      [],
    );

    expect(await createAndAddTag(['d1'], 'Acme', client, blue)).toMatchObject({
      note: 'Created Acme and added it to 1 document',
    });
  });

  it('adds the tag that already has the name when a colleague just made it', async () => {
    const sent: Sent[] = [];
    const taken = problem(409, 'tag_name_taken', {
      detail: 'A tag with this name already exists.',
      tag: { ...made, name: 'ACME', color: 'red', documentCount: 4 },
    });
    const client = clientRouting(
      {
        'POST /api/v1/tags': [409, taken],
        'POST /api/v1/documents/tags': [200, { items: tagged }],
      },
      sent,
    );

    expect(await createAndAddTag(['d1', 'd2'], 'acme', client, blue)).toEqual({
      kind: 'saved',
      documents: tagged,
      note: 'Added ACME to 2 documents',
    });
    expect(sent.map(({ call, body }) => ({ call, body }))[1]).toEqual({
      call: 'POST /api/v1/documents/tags',
      body: { documentIds: ['d1', 'd2'], add: ['t1'] },
    });
  });

  it("changes nothing and says why when the tag can't be created", async () => {
    const sent: Sent[] = [];
    const client = clientRouting(
      { 'POST /api/v1/tags': [403, problem(403, 'not_allowed', { detail: 'Not for your role.' })] },
      sent,
    );

    expect(await createAndAddTag(['d1'], 'Acme', client, blue)).toEqual({
      kind: 'failed',
      message: "'Acme' wasn't created. Not for your role.",
      gone: [],
    });
    expect(sent.map(({ call }) => call)).toEqual(['POST /api/v1/tags']);
  });

  it('says why when the tag was created but adding it failed', async () => {
    const client = clientRouting(
      {
        'POST /api/v1/tags': [201, made],
        'POST /api/v1/documents/tags': [
          404,
          problem(404, 'document_not_found', { documentIds: ['d2'] }),
        ],
      },
      [],
    );

    expect(await createAndAddTag(['d1', 'd2'], 'Acme', client, blue)).toEqual({
      kind: 'failed',
      message: '1 document was removed by someone else',
      gone: ['d2'],
    });
  });
});

describe('a bulk change on a filtered list', () => {
  // The list filtered by Invoice and Acme, with two of its rows selected.
  const filter = [invoice.id, acme.id];
  const shown = {
    items: [documentWith('d1', [acme, invoice]), documentWith('d2', [acme, invoice, tax])],
    nextCursor: 'c1',
  };

  it('marks the selected rows that lost a filter tag as no longer matching, and they leave once the selection clears', async () => {
    const outcome = await saveBulkTags(
      ['d2'],
      { kind: 'remove', tag: acme },
      clientAnswering(200, { items: [documentWith('d2', [invoice, tax])] }),
    );
    if (outcome.kind !== 'saved') throw new Error('The bulk change was not saved');
    const afterBulk = outcome.documents.reduce(withEdited, shown);

    expect(afterBulk.items.map((document) => matchesFilter(document, filter))).toEqual([
      true,
      false,
    ]);
    expect(withoutUnmatched(afterBulk, filter)).toEqual({
      items: [shown.items[0]],
      nextCursor: 'c1',
    });
  });

  it('keeps the list as it is when every row still matches', () => {
    expect(withoutUnmatched(shown, filter)).toBe(shown);
    expect(withoutUnmatched(shown, [])).toBe(shown);
  });
});
