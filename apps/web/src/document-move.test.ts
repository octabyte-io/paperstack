import { describe, expect, it } from 'vitest';
import type { Document, DocumentPage } from './document-list';
import { documentPickerOptions, folderField, withPlaced } from './document-move';
import { folderTree } from './folder-tree';

const folder = (id: string, name: string, parentId: string | null = null) => ({
  id,
  parentId,
  name,
  limited: false,
  documentCount: 0,
  level: 'delete' as const,
  createdAt: '2026-10-12T09:00:00.000Z',
  updatedAt: '2026-10-12T09:00:00.000Z',
});

// Out of order on purpose: the picker shows each level A to Z.
const tree = folderTree([
  folder('taxes', 'Taxes'),
  folder('acme', 'Acme Corp', 'clients'),
  folder('contracts', 'Contracts', 'acme'),
  folder('bluebird', 'Bluebird Bakery', 'clients'),
  folder('clients', 'Clients'),
]);

/** Each option as "<indent><label> [note] — trail", for reading the list at a glance. */
const lines = (options: ReturnType<typeof documentPickerOptions>) =>
  options.map(
    (option) =>
      `${'  '.repeat(option.depth)}${option.label}${option.note === undefined ? '' : ` [${option.note}]`}${option.trail === undefined ? '' : ` — ${option.trail}`}`,
  );

describe('the document folder picker', () => {
  it('offers "No folder", then every folder indented as a tree, the current one marked', () => {
    const options = documentPickerOptions(tree, { topLevel: 'delete', current: 'acme', query: '' });

    expect(lines(options)).toEqual([
      'No folder',
      '  Clients',
      '    Acme Corp [Current]',
      '      Contracts',
      '    Bluebird Bakery',
      '  Taxes',
    ]);
    expect(options.map((option) => option.pick)).toEqual([
      { move: null },
      { move: 'clients' },
      undefined,
      { move: 'contracts' },
      { move: 'bluebird' },
      { move: 'taxes' },
    ]);
  });

  it('marks "No folder" as current for a document at the top', () => {
    const [top] = documentPickerOptions(tree, { topLevel: 'delete', current: null, query: '' });

    expect(top).toMatchObject({ label: 'No folder', note: 'Current', pick: undefined });
  });

  it('shows only folders whose name holds what was typed, ignoring capitals, each with its trail', () => {
    const options = documentPickerOptions(tree, {
      topLevel: 'delete',
      current: null,
      query: ' CO ',
    });

    expect(lines(options)).toEqual([
      'Acme Corp — Documents › Clients',
      'Contracts — Documents › Clients › Acme Corp',
      'New folder “CO” at the top',
    ]);
  });

  it('offers to make a folder named as typed, at the top and in the current folder, when none is', () => {
    const options = documentPickerOptions(tree, {
      topLevel: 'delete',
      current: 'acme',
      query: '  Leases ',
    });

    expect(lines(options)).toEqual([
      'New folder “Leases” at the top',
      'New folder “Leases” in Acme Corp',
    ]);
    expect(options.map((option) => option.pick)).toEqual([
      { create: { name: 'Leases', parentId: null } },
      { create: { name: 'Leases', parentId: 'acme' } },
    ]);
  });

  it('offers only the top for a new folder when the document is at the top', () => {
    const options = documentPickerOptions(tree, {
      topLevel: 'delete',
      current: null,
      query: 'Leases',
    });

    expect(lines(options)).toEqual(['New folder “Leases” at the top']);
  });

  it('offers no new folder when one is named as typed, ignoring capitals', () => {
    expect(
      lines(documentPickerOptions(tree, { topLevel: 'delete', current: null, query: 'taxes' })),
    ).toEqual(['Taxes — Documents']);
  });

  describe('by level', () => {
    // Clients gives View, Acme Corp Upload (Contracts follows it), Taxes Edit.
    const levelled = folderTree([
      { ...folder('clients', 'Clients'), level: 'view' },
      { ...folder('acme', 'Acme Corp', 'clients'), level: 'upload' },
      { ...folder('contracts', 'Contracts', 'acme'), level: 'upload' },
      { ...folder('taxes', 'Taxes'), level: 'edit' },
    ]);

    it('greys out the places below Upload, the top by the top level, so they cannot be chosen', () => {
      const options = documentPickerOptions(levelled, {
        topLevel: 'download',
        current: 'taxes',
        query: '',
      });

      expect(lines(options)).toEqual([
        'No folder [Your level is too low]',
        '  Clients [Your level is too low]',
        '    Acme Corp',
        '      Contracts',
        '  Taxes [Current]',
      ]);
      expect(options.map((option) => [option.muted ?? false, option.pick])).toEqual([
        [true, undefined],
        [true, undefined],
        [false, { move: 'acme' }],
        [false, { move: 'contracts' }],
        [false, undefined],
      ]);
    });

    it('lets the top be chosen when the top level allows uploading', () => {
      const [top] = documentPickerOptions(levelled, {
        topLevel: 'upload',
        current: 'taxes',
        query: '',
      });

      expect(top).toMatchObject({ label: 'No folder', pick: { move: null } });
    });

    it('leaves out recent folders below Upload', () => {
      const options = documentPickerOptions(levelled, {
        topLevel: 'delete',
        current: 'taxes',
        query: '',
        recent: ['clients', 'contracts'],
      });

      expect(
        options.filter((option) => option.key.startsWith('recent-')).map((o) => o.label),
      ).toEqual(['Contracts']);
    });

    it('offers a new folder only where the level allows making folders (Edit)', () => {
      const name = (topLevel: 'upload' | 'edit', current: string) =>
        lines(documentPickerOptions(levelled, { topLevel, current, query: 'Leases' }));

      expect(name('upload', 'acme')).toEqual([]);
      expect(name('edit', 'acme')).toEqual(['New folder “Leases” at the top']);
      expect(name('upload', 'taxes')).toEqual(['New folder “Leases” in Taxes']);
    });
  });

  it('offers no new folder for a name a folder cannot have', () => {
    expect(
      documentPickerOptions(tree, { topLevel: 'delete', current: null, query: 'a/b' }),
    ).toEqual([]);
  });
});

describe('the Recent section of the document folder picker', () => {
  const recentLines = (options: ReturnType<typeof documentPickerOptions>) =>
    lines(options).map((line, index) => {
      const heading = options[index]?.heading;
      return heading === undefined ? line : `# ${heading} | ${line}`;
    });

  it('shows the last 3 folders filed into first, newest first, each with its trail', () => {
    const options = documentPickerOptions(tree, {
      topLevel: 'delete',
      current: null,
      query: '',
      recent: ['contracts', 'taxes', 'bluebird', 'clients', 'acme'],
    });

    expect(recentLines(options)).toEqual([
      '# Recent | Contracts — Clients › Acme Corp',
      'Taxes',
      'Bluebird Bakery — Clients',
      '# All folders | No folder [Current]',
      '  Clients',
      '    Acme Corp',
      '      Contracts',
      '    Bluebird Bakery',
      '  Taxes',
    ]);
    expect(options.slice(0, 3).map((option) => [option.key, option.pick])).toEqual([
      ['recent-contracts', { move: 'contracts' }],
      ['recent-taxes', { move: 'taxes' }],
      ['recent-bluebird', { move: 'bluebird' }],
    ]);
  });

  it('skips the folder the document is in and folders that are gone, showing current names', () => {
    const renamed = folderTree([
      folder('clients', 'Customers'),
      folder('acme', 'Acme Corp', 'clients'),
      folder('taxes', 'Taxes'),
    ]);

    const options = documentPickerOptions(renamed, {
      topLevel: 'delete',
      current: 'taxes',
      query: '',
      recent: ['gone', 'taxes', 'acme'],
    });

    expect(recentLines(options).slice(0, 2)).toEqual([
      '# Recent | Acme Corp — Customers',
      '# All folders | No folder',
    ]);
  });

  it('is hidden when empty', () => {
    const options = documentPickerOptions(tree, {
      topLevel: 'delete',
      current: null,
      query: '',
      recent: ['gone'],
    });

    expect(options.every((option) => option.heading === undefined)).toBe(true);
    expect(options[0]?.label).toBe('No folder');
  });

  it('is hidden while searching', () => {
    const options = documentPickerOptions(tree, {
      topLevel: 'delete',
      current: null,
      query: 'tax',
      recent: ['taxes'],
    });

    expect(recentLines(options)).toEqual(['Taxes — Documents', 'New folder “tax” at the top']);
  });
});

describe("the document's folder field", () => {
  const inContracts = { id: 'contracts', name: 'Contracts' };

  it('shows the trail down to its folder, and opens the picker for someone who may move it', () => {
    expect(folderField(tree, inContracts, true)).toEqual({
      trail: ['Clients', 'Acme Corp', 'Contracts'],
      opens: true,
    });
  });

  it('shows the same trail to someone who may not move it, with no picker to open', () => {
    expect(folderField(tree, inContracts, false)).toEqual({
      trail: ['Clients', 'Acme Corp', 'Contracts'],
      opens: false,
    });
  });

  it('shows no trail for a document at the top', () => {
    expect(folderField(tree, null, true).trail).toEqual([]);
  });

  it('shows the name the document carries when the folder list does not know it yet', () => {
    expect(folderField(tree, { id: 'new', name: 'Leases' }, true).trail).toEqual(['Leases']);
  });
});

const jane = { id: 'u1', name: 'Jane Müller', deactivated: false };

const document = (id: string, createdAt: string, folderId: string | null = null): Document => ({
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
  folder: folderId === null ? null : { id: folderId, name: folderId },
  values: [],
});

const d3 = document('d3', '2026-10-03T10:00:00.000Z');
const d2 = document('d2', '2026-10-02T10:00:00.000Z');
const d1 = document('d1', '2026-10-01T10:00:00.000Z');

const ids = (page: DocumentPage) => page.items.map(({ id }) => id);

describe('the list after a document moves', () => {
  it('lets the document leave the open folder at once', () => {
    const shown = { items: [d3, d2, d1], nextCursor: null };

    expect(ids(withPlaced(shown, document('d2', d2.createdAt, 'taxes'), null))).toEqual([
      'd3',
      'd1',
    ]);
  });

  it('puts it back in the same place when Undo brings it back', () => {
    const shown = { items: [d3, d1], nextCursor: null };

    expect(ids(withPlaced(shown, d2, null))).toEqual(['d3', 'd2', 'd1']);
  });

  it('keeps a document moved within the open folder in its row, as saved', () => {
    const moved = document('d2', d2.createdAt, 'taxes');
    const after = withPlaced({ items: [d3, d2, d1], nextCursor: null }, moved, 'taxes');

    expect(after.items[1]).toBe(moved);
  });
});
