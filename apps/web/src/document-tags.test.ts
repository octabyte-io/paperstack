import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import type { Document } from './document-list';
import {
  createStepView,
  findTags,
  makeTag,
  matchesEnd,
  newTagStep,
  nextTagEdits,
  noTagEdits,
  removedNote,
  saveTagChange,
  tagBoxKey,
  tagsSection,
  type TagChange,
  type TagEdits,
  shownTags,
} from './document-tags';
import type { paths } from './lib/api/schema.gen';
import type { DocumentTag } from './tag-line';

const lina = { id: 'u2', name: 'Lina Park', deactivated: false };

const acme = { id: 't1', name: 'Acme Corp', color: 'blue' } as const;
const invoice = { id: 't2', name: 'invoice', color: 'green' } as const;
const tax = { id: 't3', name: 'Tax', color: 'red' } as const;

const contract: Document = {
  id: 'd1',
  title: 'Contract',
  fileName: 'contract.pdf',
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
  tags: [acme, tax],
  folder: null,
  values: [],
};

describe('the tags the details panel shows', () => {
  it('shows the tags of the document as the api answered it when nothing is being saved', () => {
    expect(shownTags(contract.tags, [])).toEqual([acme, tax]);
  });

  it('shows a tag being added at once, in name order ignoring case', () => {
    const adding: TagChange = { kind: 'add', tag: invoice };

    expect(shownTags(contract.tags, [adding])).toEqual([acme, invoice, tax]);
  });

  it('hides a tag being removed at once', () => {
    expect(shownTags(contract.tags, [{ kind: 'remove', tag: acme }])).toEqual([tax]);
  });

  it('applies changes in the order they were made, and never shows a tag twice', () => {
    const changes: TagChange[] = [
      { kind: 'add', tag: acme },
      { kind: 'remove', tag: tax },
      { kind: 'add', tag: tax },
    ];

    expect(shownTags(contract.tags, changes)).toEqual([acme, tax]);
  });
});

/** A client whose api answers every call with `status` and `body`, recording what was sent. */
function clientAnswering(status: number, body: unknown, sent: string[] = []) {
  return createClient<paths>({
    baseUrl: 'http://paperstack.test',
    fetch: (request) => {
      sent.push(`${request.method} ${request.url}`);
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    },
  });
}

/** A client whose api never answers. */
const unreachable = createClient<paths>({
  baseUrl: 'http://paperstack.test',
  fetch: () => Promise.reject(new TypeError('Failed to fetch')),
});

const problem = (status: number, code: string, detail = 'Something the api said.') => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail,
  code,
});

describe('saving a tag change through the api', () => {
  it('adds a tag with one PUT and hands back the document as the api answered', async () => {
    const sent: string[] = [];
    const answer = { ...contract, tags: [acme, invoice, tax] };

    expect(
      await saveTagChange('d1', { kind: 'add', tag: invoice }, clientAnswering(200, answer, sent)),
    ).toEqual({ kind: 'saved', document: answer });
    expect(sent).toEqual(['PUT http://paperstack.test/api/v1/documents/d1/tags/t2']);
  });

  it('removes a tag with one DELETE and hands back the document as the api answered', async () => {
    const sent: string[] = [];
    const answer = { ...contract, tags: [tax] };

    expect(
      await saveTagChange('d1', { kind: 'remove', tag: acme }, clientAnswering(200, answer, sent)),
    ).toEqual({ kind: 'saved', document: answer });
    expect(sent).toEqual(['DELETE http://paperstack.test/api/v1/documents/d1/tags/t1']);
  });

  const trouble = "PaperStack's server had a problem or didn't answer. Try again in a moment.";

  it.each([
    [
      409,
      problem(409, 'too_many_tags', 'A document can have at most 50 tags.'),
      "'invoice' wasn't added. A document can have at most 50 tags.",
    ],
    [
      404,
      problem(404, 'tag_not_found'),
      "'invoice' wasn't added. This tag isn't available any more. It may have been deleted.",
    ],
    [
      404,
      problem(404, 'document_not_found'),
      "'invoice' wasn't added. This document isn't available. It may have been deleted.",
    ],
    [403, problem(403, 'not_allowed'), "'invoice' wasn't added. Your role doesn't allow this."],
    [
      403,
      problem(403, 'level_too_low'),
      "'invoice' wasn't added. Your level in this folder doesn't allow this.",
    ],
    [500, problem(500, 'internal_error'), `'invoice' wasn't added. ${trouble}`],
  ])('says why an add failed when the api answers %i', async (status, body, message) => {
    expect(
      await saveTagChange('d1', { kind: 'add', tag: invoice }, clientAnswering(status, body)),
    ).toEqual({ kind: 'failed', message });
  });

  it('says why a remove failed, and when the api does not answer', async () => {
    expect(await saveTagChange('d1', { kind: 'remove', tag: acme }, unreachable)).toEqual({
      kind: 'failed',
      message: `'Acme Corp' wasn't removed. ${trouble}`,
    });
  });
});

describe('finding tags to add while typing', () => {
  const listed = (...tags: DocumentTag[]) => ({
    items: tags.map((tag) => ({ ...tag, documentCount: 1, createdAt: '2026-10-01T09:00:00.000Z' })),
    nextCursor: null,
  });

  /**
   * A client whose tag list answers a search (`q`) with `matches` and an exact-name look-up
   * (`name`) with `named`, recording what was sent.
   */
  function clientListing(matches: DocumentTag[], named: DocumentTag[] = [], sent: string[] = []) {
    return createClient<paths>({
      baseUrl: 'http://paperstack.test',
      fetch: (request) => {
        sent.push(`${request.method} ${request.url}`);
        const byName = new URL(request.url).searchParams.has('name');
        return Promise.resolve(Response.json(listed(...(byName ? named : matches))));
      },
    });
  }

  it('asks the tag list for what was typed, and offers the matches not on the document yet', async () => {
    const sent: string[] = [];

    expect(await findTags(' ac ', contract.tags, clientListing([acme, invoice], [], sent))).toEqual(
      { kind: 'found', tags: [invoice], exact: false },
    );
    expect(sent.sort()).toEqual([
      'GET http://paperstack.test/api/v1/tags?name=ac&limit=1',
      'GET http://paperstack.test/api/v1/tags?q=ac&limit=10',
    ]);
  });

  it('lists the first tags by name for an empty box, at most 8', async () => {
    const sent: string[] = [];
    const many = Array.from({ length: 9 }, (_, index) => ({ ...invoice, id: `n${String(index)}` }));

    const found = await findTags('', [], clientListing(many, [], sent));

    expect(found).toEqual({ kind: 'found', tags: many.slice(0, 8), exact: false });
    expect(sent).toEqual(['GET http://paperstack.test/api/v1/tags?limit=8']);
  });

  it('tells when some tag of the organization has exactly the typed name, even beyond the matches shown', async () => {
    const sent: string[] = [];
    const before = Array.from({ length: 8 }, (_, index) => ({
      ...acme,
      id: `a${String(index)}`,
      name: `aainvoice ${String(index)}`,
    }));

    expect(await findTags('  INVOICE ', [], clientListing(before, [invoice], sent))).toEqual({
      kind: 'found',
      tags: before,
      exact: true,
    });
    expect(sent).toContain('GET http://paperstack.test/api/v1/tags?name=INVOICE&limit=1');
    expect(await findTags('invo', [], clientListing([invoice]))).toMatchObject({ exact: false });
  });

  it('says so when the tags could not be listed', async () => {
    const failed = {
      kind: 'failed',
      message:
        "Tags couldn't be listed. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    };

    expect(await findTags('ac', [], unreachable)).toEqual(failed);
    expect(await findTags('ac', [], clientAnswering(500, problem(500, 'internal_error')))).toEqual(
      failed,
    );
  });

  it('says how long to wait when the flood limit refused the tag list', async () => {
    const refused = problem(429, 'rate_limited', 'Too many requests. Try again in 7 seconds.');

    expect(await findTags('ac', [], clientAnswering(429, refused))).toEqual({
      kind: 'failed',
      message: "Tags couldn't be listed. Too many requests. Try again in 7 seconds.",
    });
  });
});

describe('what ends the matches: "Create \'…\'", the lock line, or nothing', () => {
  it('offers to create the typed name, tidied, when no tag has exactly that name', () => {
    expect(matchesEnd('  Acme   Ltd ', { exact: false, canCreate: true })).toEqual({
      kind: 'create',
      name: 'Acme Ltd',
      label: "Create 'Acme Ltd'",
    });
  });

  it('offers nothing to create when a tag has exactly that name ignoring case', () => {
    expect(matchesEnd('acme corp', { exact: true, canCreate: true })).toEqual({ kind: 'none' });
  });

  it('offers nothing to create for an empty box', () => {
    expect(matchesEnd('   ', { exact: false, canCreate: true })).toEqual({ kind: 'none' });
  });

  it('shows a lock line in place of Create to someone who may tag but not make tags', () => {
    expect(matchesEnd('Acme Ltd', { exact: false, canCreate: false })).toEqual({
      kind: 'locked',
      text: "No tag named 'Acme Ltd'. Your role can use tags but not make new ones.",
    });
    expect(matchesEnd('acme corp', { exact: true, canCreate: false })).toEqual({ kind: 'none' });
  });
});

describe('the create step', () => {
  it('starts on the typed name with one of the 12 colors picked at random', () => {
    expect(newTagStep('Acme Ltd', () => 'teal')).toEqual({
      name: 'Acme Ltd',
      color: 'teal',
      colors: [
        'red',
        'orange',
        'amber',
        'lime',
        'green',
        'teal',
        'cyan',
        'blue',
        'indigo',
        'purple',
        'pink',
        'gray',
      ],
    });
  });

  it('picks a different color each time, by default at random from the 12', () => {
    const picked = new Set(Array.from({ length: 200 }, () => newTagStep('Acme').color));

    expect(picked.size).toBeGreaterThan(1);
    expect([...picked].every((color) => newTagStep('Acme').colors.includes(color))).toBe(true);
  });

  it('previews the chip as it will be saved, and is ready once the name is not blank', () => {
    expect(createStepView({ name: '  Acme   Ltd ', color: 'pink' })).toEqual({
      preview: { name: 'Acme Ltd', color: 'pink' },
      ready: true,
    });
    expect(createStepView({ name: '  ', color: 'pink' })).toEqual({
      preview: { name: 'New tag', color: 'pink' },
      ready: false,
    });
  });
});

describe('making the new tag through the api', () => {
  const made = { ...invoice, documentCount: 0, createdAt: '2026-10-13T09:00:00.000Z' };

  it('creates it with one POST of the tidied name and the picked color', async () => {
    const sent: string[] = [];
    const bodies: unknown[] = [];
    const client = createClient<paths>({
      baseUrl: 'http://paperstack.test',
      fetch: async (request) => {
        sent.push(`${request.method} ${request.url}`);
        bodies.push(await request.json());
        return Response.json(made, { status: 201 });
      },
    });

    expect(await makeTag({ name: '  invoice ', color: 'green' }, client)).toEqual({
      kind: 'made',
      tag: invoice,
      created: true,
    });
    expect(sent).toEqual(['POST http://paperstack.test/api/v1/tags']);
    expect(bodies).toEqual([{ name: 'invoice', color: 'green' }]);
  });

  it('uses the existing tag the api carries when the name was just taken', async () => {
    const taken = {
      ...problem(409, 'tag_name_taken', "A tag named 'invoice' already exists."),
      tag: made,
    };

    expect(await makeTag({ name: 'Invoice', color: 'red' }, clientAnswering(409, taken))).toEqual({
      kind: 'made',
      tag: invoice,
      created: false,
    });
  });

  it.each([
    [
      400,
      {
        ...problem(400, 'validation_failed'),
        errors: [{ field: 'name', message: "Tag name can't be empty" }],
      },
      "'x' wasn't created. Tag name can't be empty",
    ],
    [
      403,
      problem(403, 'not_allowed', "Your role doesn't allow this."),
      "'x' wasn't created. Your role doesn't allow this.",
    ],
    [
      500,
      problem(500, 'internal_error'),
      "'x' wasn't created. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    ],
  ])('says why the tag was not made when the api answers %i', async (status, body, message) => {
    expect(await makeTag({ name: 'x', color: 'red' }, clientAnswering(status, body))).toEqual({
      kind: 'failed',
      message,
    });
  });

  it('says so when the api does not answer', async () => {
    expect(await makeTag({ name: 'x', color: 'red' }, unreachable)).toEqual({
      kind: 'failed',
      message:
        "'x' wasn't created. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

describe('keys in the "Add a tag…" box', () => {
  const box = {
    typed: 'in',
    matches: [invoice, tax],
    creates: false,
    active: 0,
    shown: contract.tags,
  };

  it('↓ and ↑ move through the matches, stopping at either end', () => {
    expect(tagBoxKey('ArrowDown', box)).toEqual({ kind: 'move', active: 1 });
    expect(tagBoxKey('ArrowDown', { ...box, active: 1 })).toEqual({ kind: 'move', active: 1 });
    expect(tagBoxKey('ArrowUp', { ...box, active: 1 })).toEqual({ kind: 'move', active: 0 });
    expect(tagBoxKey('ArrowUp', box)).toEqual({ kind: 'move', active: 0 });
  });

  it('Enter adds the match moved to', () => {
    expect(tagBoxKey('Enter', { ...box, active: 1 })).toEqual({ kind: 'add', tag: tax });
  });

  it('↓ moves on to "Create \'…\'" after the matches, and Enter there opens the create step', () => {
    const creating = { ...box, creates: true };

    expect(tagBoxKey('ArrowDown', { ...creating, active: 1 })).toEqual({ kind: 'move', active: 2 });
    expect(tagBoxKey('Enter', { ...creating, active: 2 })).toEqual({ kind: 'create' });
    expect(tagBoxKey('Enter', { ...creating, matches: [], active: 0 })).toEqual({
      kind: 'create',
    });
  });

  it('Enter does nothing when nothing matches', () => {
    expect(tagBoxKey('Enter', { ...box, matches: [] })).toEqual({ kind: 'none' });
  });

  it('one Backspace in the empty box removes the last tag', () => {
    expect(tagBoxKey('Backspace', { ...box, typed: '' })).toEqual({ kind: 'remove', tag: tax });
  });

  it('Backspace only deletes text when something is typed, or when there are no tags', () => {
    expect(tagBoxKey('Backspace', box)).toEqual({ kind: 'none' });
    expect(tagBoxKey('Backspace', { ...box, typed: '', shown: [] })).toEqual({ kind: 'none' });
  });

  it('Esc closes the matches', () => {
    expect(tagBoxKey('Escape', box)).toEqual({ kind: 'close' });
  });
});

describe('the Tags section of the details panel', () => {
  it('says how many tags the document has, and offers + Add and the box to someone who may edit', () => {
    expect(tagsSection(true, 2)).toEqual({
      heading: 'Tags · 2',
      removable: true,
      box: 'open',
      empty: false,
    });
  });

  it('offers nothing to add when the document already has 50 tags, and says why', () => {
    expect(tagsSection(true, 50)).toEqual({
      heading: 'Tags · 50',
      removable: true,
      box: 'full',
      empty: false,
    });
  });

  it('shows a Viewer the tags only: no ×, no box, no + Add', () => {
    expect(tagsSection(false, 2)).toEqual({
      heading: 'Tags · 2',
      removable: false,
      box: 'none',
      empty: false,
    });
  });

  it('says "No tags" to a Viewer when there are none', () => {
    expect(tagsSection(false, 0)).toMatchObject({ heading: 'Tags · 0', empty: true });
    expect(tagsSection(true, 0)).toMatchObject({ empty: false, box: 'open' });
  });

  it("notes a removal by the tag's name, for the Undo toast", () => {
    expect(removedNote(acme)).toBe("Removed 'Acme Corp'");
  });
});

describe('changing tags in the panel, one save at a time', () => {
  const adding: TagChange = { kind: 'add', tag: invoice };
  const removing: TagChange = { kind: 'remove', tag: acme };
  const started = (change: TagChange, from: TagEdits = noTagEdits) =>
    nextTagEdits(from, { type: 'start', change });

  it('a pick sends one add and shows the tag at once', () => {
    const { state, send } = started(adding);

    expect(send).toEqual({ key: 1, change: adding });
    expect(
      shownTags(
        contract.tags,
        state.pending.map((edit) => edit.change),
      ),
    ).toEqual([acme, invoice, tax]);
  });

  it('once the add is saved, shows a "Saved" tick and no note', () => {
    const { state } = started(adding);
    const answer = { ...contract, tags: [acme, invoice, tax] };

    const after = nextTagEdits(state, {
      type: 'answered',
      key: 1,
      outcome: { kind: 'saved', document: answer },
    }).state;

    expect(after).toEqual({ pending: [], lastKey: 1, saved: true, note: undefined });
    expect(nextTagEdits(after, { type: 'tickShown' }).state.saved).toBe(false);
  });

  it('once a removal is saved, notes it for Undo', () => {
    const { state } = started(removing);

    const after = nextTagEdits(state, {
      type: 'answered',
      key: 1,
      outcome: { kind: 'saved', document: { ...contract, tags: [tax] } },
    }).state;

    expect(after.note).toEqual({ kind: 'removed', tag: acme });
    expect(after.saved).toBe(true);
  });

  it('Undo adds the removed tag back and puts the note away', () => {
    const removed: TagEdits = { ...noTagEdits, lastKey: 1, note: { kind: 'removed', tag: acme } };

    const { state, send } = nextTagEdits(removed, {
      type: 'start',
      change: { kind: 'add', tag: acme },
    });

    expect(send).toEqual({ key: 2, change: { kind: 'add', tag: acme } });
    expect(state.note).toBeUndefined();
  });

  it('a failed change goes back to how it was and shows the error', () => {
    const { state } = started(adding);

    const after = nextTagEdits(state, {
      type: 'answered',
      key: 1,
      outcome: { kind: 'failed', message: "'invoice' wasn't added. Try again." },
    }).state;

    expect(
      shownTags(
        contract.tags,
        after.pending.map((edit) => edit.change),
      ),
    ).toEqual(contract.tags);
    expect(after.note).toEqual({ kind: 'error', message: "'invoice' wasn't added. Try again." });
    expect(after.saved).toBe(false);
  });

  it('keeps showing a change still being saved when an earlier one is answered', () => {
    const first = started(adding).state;
    const both = started(removing, first).state;

    const after = nextTagEdits(both, {
      type: 'answered',
      key: 1,
      outcome: { kind: 'saved', document: { ...contract, tags: [acme, invoice, tax] } },
    }).state;

    expect(after.pending).toEqual([{ key: 2, change: removing }]);
  });

  it('the note can be put away', () => {
    const noted: TagEdits = { ...noTagEdits, note: { kind: 'removed', tag: acme } };

    expect(nextTagEdits(noted, { type: 'noteClosed' }).state.note).toBeUndefined();
  });
});
