import createClient from 'openapi-fetch';
import { describe, expect, it } from 'vitest';
import { type Document, withEdited } from './document-list';
import {
  descriptionCounter,
  editedLine,
  type InPlace,
  keyAction,
  lockedTail,
  moveDocument,
  nextInPlace,
  saveEdit,
  shownDescription,
} from './document-edit';
import type { paths } from './lib/api/schema.gen';

const lina = { id: 'u2', name: 'Lina Park', deactivated: false };

const invoice: Document = {
  id: 'd1',
  title: 'Invoice 1042',
  fileName: 'scan_0042.pdf',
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
  tags: [],
  folder: null,
  values: [],
};

const showing: InPlace = { kind: 'showing' };

/** A key pressed in an in-place box, with Ctrl or ⌘ held when `modifier` says so. */
const press = (key: string, modifier?: 'ctrlKey' | 'metaKey') => ({
  key,
  ctrlKey: modifier === 'ctrlKey',
  metaKey: modifier === 'metaKey',
});

describe('editing the title in place', () => {
  it('clicking the title opens a box holding it', () => {
    expect(nextInPlace(showing, { type: 'open' }, invoice, 'title')).toEqual({
      state: { kind: 'editing', draft: 'Invoice 1042' },
    });
  });

  const editing = (draft: string): InPlace => ({ kind: 'editing', draft });

  it('keeps what is typed in the box', () => {
    expect(
      nextInPlace(editing('Invoice 1042'), { type: 'type', draft: 'March bill' }, invoice, 'title'),
    ).toEqual({ state: { kind: 'editing', draft: 'March bill' } });
  });

  it('Enter saves and Esc cancels; other keys do nothing special', () => {
    expect(keyAction(press('Enter'), 'title')).toBe('commit');
    expect(keyAction(press('Escape'), 'title')).toBe('cancel');
    expect(keyAction(press('a'), 'title')).toBeUndefined();
  });

  it('saving sends only the changed title, trimmed, and waits for the api', () => {
    expect(nextInPlace(editing('  March bill  '), { type: 'commit' }, invoice, 'title')).toEqual({
      state: { kind: 'saving', draft: '  March bill  ' },
      send: { title: 'March bill' },
    });
  });

  it('saving an unchanged title closes the box and sends nothing', () => {
    expect(nextInPlace(editing(' Invoice 1042 '), { type: 'commit' }, invoice, 'title')).toEqual({
      state: showing,
    });
  });

  it('cancelling closes the box and sends nothing', () => {
    expect(nextInPlace(editing('March bill'), { type: 'cancel' }, invoice, 'title')).toEqual({
      state: showing,
    });
  });

  it.each(['', '   '])(
    'refuses the blank title %j with a message, keeping the box open',
    (draft) => {
      expect(nextInPlace(editing(draft), { type: 'commit' }, invoice, 'title')).toEqual({
        state: { kind: 'editing', draft, problem: "The title can't be empty" },
      });
    },
  );

  it('clears the message once something is typed', () => {
    const refused: InPlace = { kind: 'editing', draft: '', problem: "The title can't be empty" };

    expect(nextInPlace(refused, { type: 'type', draft: 'M' }, invoice, 'title')).toEqual({
      state: { kind: 'editing', draft: 'M' },
    });
  });

  it('closes the box once the api saved it', () => {
    const saving: InPlace = { kind: 'saving', draft: 'March bill' };

    expect(nextInPlace(saving, { type: 'saved' }, invoice, 'title')).toEqual({ state: showing });
  });

  it('keeps the box open with the reason when the save failed', () => {
    const saving: InPlace = { kind: 'saving', draft: 'March bill' };

    expect(
      nextInPlace(
        saving,
        { type: 'failed', message: "This document isn't available" },
        invoice,
        'title',
      ),
    ).toEqual({
      state: { kind: 'editing', draft: 'March bill', problem: "This document isn't available" },
    });
  });

  it('ignores a second commit while saving, so clicking away after Enter sends once', () => {
    const saving: InPlace = { kind: 'saving', draft: 'March bill' };

    expect(nextInPlace(saving, { type: 'commit' }, invoice, 'title')).toEqual({ state: saving });
  });
});

describe('renaming the file name in place', () => {
  const editing = (draft: string): InPlace => ({ kind: 'editing', draft });
  const named = (fileName: string): Document => ({ ...invoice, fileName });

  it('opens a box holding the file name without its extension, which stays as a locked tail', () => {
    expect(nextInPlace(showing, { type: 'open' }, invoice, 'fileName')).toEqual({
      state: { kind: 'editing', draft: 'scan_0042' },
    });
    expect(lockedTail(invoice)).toBe('.pdf');
  });

  it.each([
    ['README', 'README', ''],
    ['.bashrc', '.bashrc', ''],
    ['report.final.docx', 'report.final', '.docx'],
  ])('splits %j into the box %j and the locked tail %j', (fileName, draft, tail) => {
    expect(nextInPlace(showing, { type: 'open' }, named(fileName), 'fileName').state).toEqual({
      kind: 'editing',
      draft,
    });
    expect(lockedTail(named(fileName))).toBe(tail);
  });

  it('saving sends only the new file name, trimmed, with the extension put back', () => {
    expect(
      nextInPlace(editing(' Electricity March '), { type: 'commit' }, invoice, 'fileName'),
    ).toEqual({
      state: { kind: 'saving', draft: ' Electricity March ' },
      send: { fileName: 'Electricity March.pdf' },
    });
  });

  it('sends nothing when the file name is the same once normalized', () => {
    expect(
      nextInPlace(editing('Cafe\u0301'), { type: 'commit' }, named('Caf\u00e9.pdf'), 'fileName'),
    ).toEqual({ state: showing });
  });

  it.each([
    ['  ', "The file name can't be empty"],
    ['a/b', "A file name can't contain / or \\"],
    ['a\\b', "A file name can't contain / or \\"],
  ])('refuses %j with %j, keeping the box open', (draft, problem) => {
    expect(nextInPlace(editing(draft), { type: 'commit' }, invoice, 'fileName')).toEqual({
      state: { kind: 'editing', draft, problem },
    });
  });
});

describe('writing the description in place', () => {
  const editing = (draft: string): InPlace => ({ kind: 'editing', draft });
  const noted = (description: string): Document => ({ ...invoice, description });

  it('clicking the description opens a box holding it, line breaks and all', () => {
    expect(
      nextInPlace(showing, { type: 'open' }, noted('Paid.\nSee page 2.'), 'description'),
    ).toEqual({ state: { kind: 'editing', draft: 'Paid.\nSee page 2.' } });
  });

  it('Enter adds a line; Ctrl+Enter or ⌘+Enter saves; Esc cancels', () => {
    expect(keyAction(press('Enter'), 'description')).toBeUndefined();
    expect(keyAction(press('Enter', 'ctrlKey'), 'description')).toBe('commit');
    expect(keyAction(press('Enter', 'metaKey'), 'description')).toBe('commit');
    expect(keyAction(press('Escape'), 'description')).toBe('cancel');
  });

  it('saving sends the description as written, keeping its line breaks', () => {
    const draft = 'Signed copy.\n\n  Deposit on page 2. ';

    expect(nextInPlace(editing(draft), { type: 'commit' }, invoice, 'description')).toEqual({
      state: { kind: 'saving', draft },
      send: { description: draft },
    });
  });

  it.each(['', ' \n  '])('clearing the box to %j saves an empty description', (draft) => {
    expect(
      nextInPlace(editing(draft), { type: 'commit' }, noted('Old note'), 'description'),
    ).toEqual({ state: { kind: 'saving', draft }, send: { description: '' } });
  });

  it('saving an unchanged or still empty description closes the box and sends nothing', () => {
    expect(
      nextInPlace(editing('Paid.'), { type: 'commit' }, noted('Paid.'), 'description'),
    ).toEqual({ state: showing });
    expect(nextInPlace(editing('  '), { type: 'commit' }, invoice, 'description')).toEqual({
      state: showing,
    });
  });

  it('cancelling closes the box and sends nothing', () => {
    expect(nextInPlace(editing('Paid.'), { type: 'cancel' }, invoice, 'description')).toEqual({
      state: showing,
    });
  });

  it('refuses a description over 2,000 characters, keeping the box open', () => {
    const draft = 'a'.repeat(2001);

    expect(nextInPlace(editing(draft), { type: 'commit' }, invoice, 'description')).toEqual({
      state: { kind: 'editing', draft, problem: 'The description can be at most 2,000 characters' },
    });
  });

  it('counts characters as the api does, so 2,000 emoji are allowed', () => {
    const draft = '📄'.repeat(2000);

    expect(nextInPlace(editing(draft), { type: 'commit' }, invoice, 'description')).toEqual({
      state: { kind: 'saving', draft },
      send: { description: draft },
    });
    expect(descriptionCounter('📄'.repeat(1900))).toEqual({ text: '1,900 / 2,000', over: false });
  });

  it('shows a character counter only near 2,000', () => {
    expect(descriptionCounter('a'.repeat(1799))).toBeUndefined();
    expect(descriptionCounter('a'.repeat(1800))).toEqual({ text: '1,800 / 2,000', over: false });
    expect(descriptionCounter('a'.repeat(2000))).toEqual({ text: '2,000 / 2,000', over: false });
    expect(descriptionCounter('a'.repeat(2003))).toEqual({ text: '2,003 / 2,000', over: true });
  });
});

describe('the description as the panel shows it', () => {
  it('offers "+ Add a description" when empty to someone who may edit', () => {
    expect(shownDescription('', true)).toEqual({ kind: 'add' });
  });

  it('shows nothing for an empty description to a Viewer, so there is no box to open', () => {
    expect(shownDescription('', false)).toEqual({ kind: 'none' });
  });

  it('shows a short description whole, editable only for someone who may edit', () => {
    expect(shownDescription('Paid.\nSee page 2.', true)).toEqual({
      kind: 'text',
      long: false,
      editable: true,
    });
    expect(shownDescription('Paid.', false)).toEqual({
      kind: 'text',
      long: false,
      editable: false,
    });
  });

  it.each([
    ['more than 4 lines', 'one\ntwo\nthree\nfour\nfive'],
    ['lines that wrap past 4 in the panel', 'word '.repeat(60)],
  ])('shows 4 lines and "Show more" for %s', (_, description) => {
    expect(shownDescription(description, false)).toEqual({
      kind: 'text',
      long: true,
      editable: false,
    });
  });

  it('keeps 4 short lines whole', () => {
    expect(shownDescription('one\ntwo\nthree\nfour', true)).toMatchObject({ long: false });
  });
});

/** A client whose api answers every call with `status` and `body`, recording what was sent. */
function clientAnswering(status: number, body: unknown, sent: unknown[] = []) {
  return createClient<paths>({
    baseUrl: 'http://paperstack.test',
    fetch: async (request) => {
      sent.push({
        method: request.method,
        url: request.url,
        body: (await request.json()) as unknown,
      });
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
}

const problem = (status: number, code: string, errors?: object[]) => ({
  type: 'about:blank',
  title: 'Problem',
  status,
  detail: 'Something the api said.',
  code,
  ...(errors && { errors }),
});

const serverTrouble =
  "The change wasn't saved: PaperStack's server had a problem. Try again in a moment.";

describe('saving an edit through the api', () => {
  it('sends only the changed fields for the document and hands back the saved document', async () => {
    const sent: unknown[] = [];
    const saved = { ...invoice, title: 'March bill' };

    expect(
      await saveEdit('d1', { title: 'March bill' }, clientAnswering(200, saved, sent)),
    ).toEqual({
      kind: 'saved',
      document: saved,
    });
    expect(sent).toEqual([
      {
        method: 'PATCH',
        url: 'http://paperstack.test/api/v1/documents/d1',
        body: { title: 'March bill' },
      },
    ]);
  });

  it.each([
    [404, problem(404, 'document_not_found'), "This document isn't available"],
    [403, problem(403, 'not_allowed'), "Your role doesn't allow this."],
    [403, problem(403, 'level_too_low'), "Your level in this folder doesn't allow this."],
    [403, problem(403, 'more_people_would_see'), 'Something the api said.'],
    [404, problem(404, 'folder_not_found'), "This folder isn't available any more."],
    [
      400,
      problem(400, 'validation_failed', [{ field: 'title', message: 'Must be one line of text.' }]),
      'Must be one line of text.',
    ],
    [500, problem(500, 'internal_error'), serverTrouble],
  ])('says why when the api answers %i', async (status, body, message) => {
    expect(await saveEdit('d1', { title: 'X' }, clientAnswering(status, body))).toEqual({
      kind: 'failed',
      message,
    });
  });

  it('says so when the api does not answer', async () => {
    const client = createClient<paths>({
      baseUrl: 'http://paperstack.test',
      fetch: () => Promise.reject(new TypeError('Failed to fetch')),
    });

    expect(await saveEdit('d1', { title: 'X' }, client)).toEqual({
      kind: 'failed',
      message: serverTrouble,
    });
  });
});

describe('moving a document through the api', () => {
  const losing = [{ id: 'd1', title: 'Invoice 1042', someone: true }];

  it('hands back who would lose access when the api refuses the move for it', async () => {
    const body = { ...problem(409, 'people_would_lose_access'), losingAccess: losing };

    expect(await moveDocument('d1', 'f2', false, clientAnswering(409, body))).toEqual({
      kind: 'losesAccess',
      losing,
    });
  });

  it('sends trimAccess only to move anyway', async () => {
    const sent: { body: unknown }[] = [];
    const moved = { ...invoice, folder: { id: 'f2', name: 'Archive' } };

    await moveDocument('d1', 'f2', false, clientAnswering(200, moved, sent));
    await moveDocument('d1', null, true, clientAnswering(200, moved, sent));

    expect(sent.map((call) => call.body)).toEqual([
      { folderId: 'f2' },
      { folderId: null, trimAccess: true },
    ]);
  });
});

describe('who last changed the details', () => {
  // Sunday Oct 11, 2026, 10:30 AM in New York.
  const now = new Date('2026-10-11T14:30:00Z');
  const newYork = { locale: 'en-US', timeZone: 'America/New_York' };
  const edited = (updatedAt: string): Document => ({
    ...invoice,
    updatedAt,
    updatedBy: { id: 'u3', name: 'Tom Becker', deactivated: false },
  });

  it('says "Edited <when> by <who>" once the details were changed', () => {
    expect(editedLine(edited('2026-10-11T14:02:00Z'), now, newYork)).toEqual({
      text: 'Edited today, 10:02 AM by Tom Becker',
      full: 'Oct 11, 2026, 10:02 AM',
    });
    expect(editedLine(edited('2026-10-06T16:00:00Z'), now, newYork)?.text).toBe(
      'Edited Oct 6 by Tom Becker',
    );
    expect(editedLine(edited('2026-10-11T14:29:30Z'), now, newYork)?.text).toBe(
      'Edited just now by Tom Becker',
    );
  });

  it('says nothing for a document never changed since its upload', () => {
    expect(editedLine(invoice, now, newYork)).toBeUndefined();
  });
});

describe('the list after a save', () => {
  it('replaces the saved row in place, never moving it', () => {
    const shown = {
      items: [{ ...invoice, id: 'd3' }, invoice, { ...invoice, id: 'd0' }],
      nextCursor: 'after-d0',
    };
    const saved = { ...invoice, title: 'March bill' };

    expect(withEdited(shown, saved)).toEqual({
      items: [{ ...invoice, id: 'd3' }, saved, { ...invoice, id: 'd0' }],
      nextCursor: 'after-d0',
    });
  });
});
