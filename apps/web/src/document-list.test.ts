import { describe, expect, it } from 'vitest';
import { withNextPage } from './all-pages';
import { type Document, detailsAfterSave, withUploaded } from './document-list';

const jane = { id: 'u1', name: 'Jane Müller', deactivated: false };

const summary = (id: string): Document => ({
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
  createdAt: '2026-10-09T16:21:00.000Z',
  createdBy: jane,
  updatedAt: '2026-10-09T16:21:00.000Z',
  updatedBy: jane,
  tags: [],
  folder: null,
  values: [],
});

describe('the list after Show more', () => {
  it('appends the next page under the rows shown and takes its cursor', () => {
    const shown = { items: [summary('d4'), summary('d3')], nextCursor: 'after-d3' };

    const after = withNextPage(shown, { items: [summary('d2'), summary('d1')], nextCursor: null });

    expect(after.items.map(({ id }) => id)).toEqual(['d4', 'd3', 'd2', 'd1']);
    expect(after.nextCursor).toBeNull();
  });

  it('never shows a document twice', () => {
    const shown = { items: [summary('d3'), summary('d2')], nextCursor: 'after-d2' };

    const after = withNextPage(shown, {
      items: [summary('d2'), summary('d1')],
      nextCursor: 'after-d1',
    });

    expect(after.items.map(({ id }) => id)).toEqual(['d3', 'd2', 'd1']);
    expect(after.nextCursor).toBe('after-d1');
  });
});

describe('the list after an upload', () => {
  it('shows the new document first and keeps the cursor', () => {
    const shown = { items: [summary('d2'), summary('d1')], nextCursor: 'after-d1' };

    const after = withUploaded(shown, summary('d3'));

    expect(after.items.map(({ id }) => id)).toEqual(['d3', 'd2', 'd1']);
    expect(after.nextCursor).toBe('after-d1');
  });
});

describe('the open details after a save comes back', () => {
  it('shows the saved document when it is still the one open', () => {
    const saved = { ...summary('d1'), title: 'Lease' };

    expect(detailsAfterSave(summary('d1'), saved)).toBe(saved);
  });

  it('stays on the document opened since, when the save was for another', () => {
    const open = summary('d2');

    expect(detailsAfterSave(open, { ...summary('d1'), title: 'Lease' })).toBe(open);
  });
});
