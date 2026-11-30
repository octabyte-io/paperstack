import { describe, expect, it } from 'vitest';
import { withNextPage } from './all-pages';
import { type Document, type DocumentPage } from './document-list';
import {
  deleteForGoodOutcome,
  emptyTrashOutcome,
  moveToTrashOutcome,
  restoreOutcome,
  withoutDocument,
  withRestored,
} from './document-trash';

const jane = { id: 'u1', name: 'Jane Müller', deactivated: false };

const document = (id: string, createdAt: string): Document => ({
  id,
  title: id,
  fileName: `${id}.pdf`,
  description: '',
  mimeType: 'application/pdf',
  sizeBytes: 1,
  versionNumber: 1,
  versionId: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  thumbnailUrl: null,
  thumbnailPending: false,
  level: 'delete',
  limited: false,
  pluginsCanSee: true,
  createdAt,
  createdBy: jane,
  updatedAt: createdAt,
  updatedBy: jane,
  tags: [],
  folder: null,
  values: [],
});

const d4 = document('d4', '2026-10-04T10:00:00.000Z');
const d3 = document('d3', '2026-10-03T10:00:00.000Z');
const d2 = document('d2', '2026-10-02T10:00:00.000Z');
const d1 = document('d1', '2026-10-01T10:00:00.000Z');

const ids = (page: DocumentPage) => page.items.map(({ id }) => id);

describe('the list after moving a document to the trash', () => {
  it('leaves the document out and keeps the cursor', () => {
    const after = withoutDocument({ items: [d4, d3, d2], nextCursor: 'after-d2' }, 'd3');

    expect(ids(after)).toEqual(['d4', 'd2']);
    expect(after.nextCursor).toBe('after-d2');
  });
});

describe('the list after Undo restores a document', () => {
  it('puts it back in its old place, newest upload first', () => {
    const after = withRestored({ items: [d4, d2, d1], nextCursor: null }, d3);

    expect(ids(after)).toEqual(['d4', 'd3', 'd2', 'd1']);
  });

  it('puts it last when it is older than every row shown', () => {
    expect(ids(withRestored({ items: [d4, d3], nextCursor: null }, d1))).toEqual([
      'd4',
      'd3',
      'd1',
    ]);
  });

  it('leaves it out when its place is on a page not loaded yet, so Show more brings it', () => {
    const shown = { items: [d4, d3], nextCursor: 'after-d3' };
    const restored = withRestored(shown, d1);

    expect(ids(restored)).toEqual(['d4', 'd3']);
    expect(ids(withNextPage(restored, { items: [d2, d1], nextCursor: null }))).toEqual([
      'd4',
      'd3',
      'd2',
      'd1',
    ]);
  });

  it('puts it among the rows shown when its place is there, even with more pages', () => {
    expect(ids(withRestored({ items: [d4, d2], nextCursor: 'after-d2' }, d3))).toEqual([
      'd4',
      'd3',
      'd2',
    ]);
  });

  it('orders documents uploaded at the same moment by id, as the api does', () => {
    const same = '2026-10-02T10:00:00.000Z';
    const shown = { items: [document('b', same), document('a', same)], nextCursor: null };

    expect(ids(withRestored(shown, document('c', same)))).toEqual(['c', 'b', 'a']);
    expect(ids(withRestored(shown, document('ab', same)))).toEqual(['b', 'ab', 'a']);
  });

  it('never shows the document twice', () => {
    expect(ids(withRestored({ items: [d4, d3, d2], nextCursor: null }, d3))).toEqual([
      'd4',
      'd3',
      'd2',
    ]);
  });
});

describe('what moving to the trash comes to', () => {
  it('is done on 204', () => {
    expect(moveToTrashOutcome(204, undefined)).toEqual({ kind: 'trashed' });
  });

  it('is gone, with a calm note, when the document no longer exists', () => {
    expect(
      moveToTrashOutcome(404, { code: 'document_not_found', detail: 'This document does not…' }),
    ).toEqual({ kind: 'gone', note: "This document isn't available. It may have been deleted." });
  });

  it("says when the person's role doesn't allow it", () => {
    expect(moveToTrashOutcome(403, { code: 'not_allowed', detail: '…' })).toEqual({
      kind: 'failed',
      note: "Not moved to the trash. Your role doesn't allow this.",
    });
  });

  it("says when the person's level in the folder doesn't allow it", () => {
    expect(moveToTrashOutcome(403, { code: 'level_too_low', detail: '…' })).toEqual({
      kind: 'failed',
      note: "Not moved to the trash. Your level in this folder doesn't allow this.",
    });
  });

  it.each([
    [500, { code: 'internal_error', detail: '…' }],
    [0, undefined],
  ])('asks to try again when the server answers %i', (status, body) => {
    expect(moveToTrashOutcome(status, body)).toEqual({
      kind: 'failed',
      note: "Not moved to the trash. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

describe('what Undo comes to', () => {
  it('is done on 204', () => {
    expect(restoreOutcome(204, undefined)).toEqual({ kind: 'restored' });
  });

  it('says the document could not be taken back when it is no longer in the trash', () => {
    expect(restoreOutcome(404, { code: 'document_not_found', detail: '…' })).toEqual({
      kind: 'failed',
      note: "Not restored. This document isn't in the trash any more.",
    });
  });

  it('asks to try again when the server has trouble', () => {
    expect(restoreOutcome(0, undefined)).toEqual({
      kind: 'failed',
      note: "Not restored. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

describe('what Delete for good comes to', () => {
  it('is done on 204', () => {
    expect(deleteForGoodOutcome(204, undefined)).toEqual({ kind: 'deleted' });
  });

  it('is gone, so its row leaves anyway, when the document is no longer in the trash', () => {
    expect(deleteForGoodOutcome(404, { code: 'document_not_found', detail: '…' })).toEqual({
      kind: 'gone',
      note: "This document isn't in the trash any more.",
    });
  });

  it("says when the person's role doesn't allow it", () => {
    expect(deleteForGoodOutcome(403, { code: 'not_allowed', detail: '…' })).toEqual({
      kind: 'failed',
      note: "Not deleted. Your role doesn't allow this.",
    });
  });

  it('asks to try again when the server has trouble', () => {
    expect(deleteForGoodOutcome(0, undefined)).toEqual({
      kind: 'failed',
      note: "Not deleted. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});

describe('what Empty trash comes to', () => {
  it('is done on 204', () => {
    expect(emptyTrashOutcome(204, undefined)).toEqual({ kind: 'emptied' });
  });

  it("says when the person's role doesn't allow it", () => {
    expect(emptyTrashOutcome(403, { code: 'not_allowed', detail: '…' })).toEqual({
      kind: 'failed',
      note: "The trash wasn't emptied. Your role doesn't allow this.",
    });
  });

  it('asks to try again when the server has trouble', () => {
    expect(emptyTrashOutcome(500, { code: 'internal_error', detail: '…' })).toEqual({
      kind: 'failed',
      note: "The trash wasn't emptied. PaperStack's server had a problem or didn't answer. Try again in a moment.",
    });
  });
});
