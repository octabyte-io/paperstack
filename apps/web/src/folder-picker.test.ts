import { describe, expect, it } from 'vitest';
import {
  canPick,
  movedLine,
  pickerKey,
  pickerRows,
  placeKey,
  placeOfKey,
  startOpen,
} from './folder-picker';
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

/** Each row as "<indent><name> [note]", for reading the list at a glance. */
const lines = (rows: ReturnType<typeof pickerRows>) =>
  rows.map(
    (row) =>
      `${'  '.repeat(row.depth)}${row.name}${row.note === undefined ? '' : ` [${row.note}]`}`,
  );

describe('the folder picker rows', () => {
  it('starts with the top, then the top folders, going inside only the open branches', () => {
    const rows = pickerRows(tree, {
      topLabel: 'Documents (no folder)',
      current: 'taxes',
      open: new Set(['clients']),
      query: '',
    });

    expect(lines(rows)).toEqual([
      'Documents (no folder)',
      '  Clients',
      '    Acme Corp',
      '    Bluebird Bakery',
      '  Taxes [Current]',
    ]);
    expect(rows.map((row) => row.id)).toEqual([null, 'clients', 'acme', 'bluebird', 'taxes']);
    expect(rows.map((row) => [row.hasChildren, row.open])).toEqual([
      [false, false],
      [true, true],
      [true, false],
      [false, false],
      [false, false],
    ]);
  });

  it('greys the folder being moved and every folder inside it, with the reason', () => {
    const rows = pickerRows(tree, {
      topLabel: 'Documents (no folder)',
      current: null,
      moving: 'clients',
      open: new Set(['clients', 'acme']),
      query: '',
    });

    expect(lines(rows)).toEqual([
      'Documents (no folder) [Current]',
      '  Clients [The folder itself]',
      '    Acme Corp [Inside this folder]',
      '      Contracts [Inside this folder]',
      '    Bluebird Bakery [Inside this folder]',
      '  Taxes',
    ]);
    expect(rows.map((row) => row.blocked)).toEqual([false, true, true, true, true, false]);
  });

  it('marks the parent of the folder being moved as Current, and only greys its own branch', () => {
    const rows = pickerRows(tree, {
      topLabel: 'Documents (no folder)',
      current: 'clients',
      moving: 'acme',
      open: new Set(['clients']),
      query: '',
    });

    expect(lines(rows)).toEqual([
      'Documents (no folder)',
      '  Clients [Current]',
      '    Acme Corp [The folder itself]',
      '    Bluebird Bakery',
      '  Taxes',
    ]);
  });

  it('while searching, lists every folder whose name holds the words, ignoring capitals and accents, with its trail', () => {
    const rows = pickerRows(tree, {
      topLabel: 'Documents (no folder)',
      current: null,
      moving: 'acme',
      open: new Set(),
      query: '  CÓ ',
    });

    expect(rows.map((row) => [row.name, row.trail, row.note, row.depth])).toEqual([
      ['Acme Corp', 'Documents › Clients', 'The folder itself', 0],
      ['Contracts', 'Documents › Clients › Acme Corp', 'Inside this folder', 0],
    ]);
  });

  it('greys out the places whose level is below what the move needs, the top by the top level', () => {
    const levelled = folderTree([
      { ...folder('clients', 'Clients'), level: 'view' },
      { ...folder('acme', 'Acme Corp', 'clients'), level: 'edit' },
      { ...folder('taxes', 'Taxes'), level: 'upload' },
    ]);
    const rows = (top: 'view' | 'edit', needed: 'upload' | 'edit') =>
      pickerRows(levelled, {
        topLabel: 'Documents (no folder)',
        current: 'taxes',
        open: new Set(['clients']),
        query: '',
        needs: { level: needed, top },
      });

    expect(lines(rows('view', 'upload'))).toEqual([
      'Documents (no folder) [Your level is too low]',
      '  Clients [Your level is too low]',
      '    Acme Corp',
      '  Taxes [Current]',
    ]);
    expect(rows('view', 'upload').map((row) => row.blocked)).toEqual([true, true, false, false]);
    expect(
      rows('edit', 'edit')
        .filter(canPick)
        .map((row) => row.id),
    ).toEqual([null, 'acme']);
    expect(lines(rows('edit', 'edit'))).toContain('  Taxes [Current]');
  });

  it('keeps saying why the folder being moved, or a folder inside it, cannot take it', () => {
    const levelled = folderTree([
      { ...folder('clients', 'Clients'), level: 'view' },
      { ...folder('acme', 'Acme Corp', 'clients'), level: 'view' },
    ]);
    const rows = pickerRows(levelled, {
      topLabel: 'Documents (no folder)',
      current: null,
      moving: 'clients',
      open: new Set(['clients']),
      query: '',
      needs: { level: 'edit', top: 'delete' },
    });

    expect(lines(rows)).toEqual([
      'Documents (no folder) [Current]',
      '  Clients [The folder itself]',
      '    Acme Corp [Inside this folder]',
    ]);
  });

  it('while searching, finds nothing for a name no folder has', () => {
    const rows = pickerRows(tree, {
      topLabel: 'Documents (no folder)',
      current: null,
      open: new Set(),
      query: 'Receipts',
    });

    expect(rows).toEqual([]);
  });
});

describe('the folder picker keys', () => {
  const rows = pickerRows(tree, {
    topLabel: 'Documents (no folder)',
    current: 'taxes',
    open: new Set(['clients']),
    query: '',
  });

  it.each([
    ['ArrowDown', null, { select: 'clients' }],
    ['ArrowDown', 'taxes', { select: 'taxes' }],
    ['ArrowUp', 'clients', { select: null }],
    ['ArrowUp', null, { select: null }],
    ['ArrowDown', 'gone', { select: null }],
    ['ArrowRight', 'acme', { open: ['acme', true] }],
    ['ArrowRight', 'clients', { select: 'acme' }],
    ['ArrowRight', 'bluebird', undefined],
    ['ArrowLeft', 'clients', { open: ['clients', false] }],
    ['ArrowLeft', 'bluebird', { select: 'clients' }],
    ['ArrowLeft', 'taxes', { select: null }],
    ['ArrowLeft', null, undefined],
    ['a', 'taxes', undefined],
  ] as const)('%s on %s', (key, selected, step) => {
    expect(pickerKey(rows, selected, key)).toEqual(step);
  });
});

describe('what can be picked', () => {
  it('is any row but the current place and the blocked ones', () => {
    const rows = pickerRows(tree, {
      topLabel: 'Documents (no folder)',
      current: 'clients',
      moving: 'acme',
      open: new Set(['clients']),
      query: '',
    });

    expect(rows.filter(canPick).map((row) => row.id)).toEqual([null, 'bluebird', 'taxes']);
  });
});

describe('the branches that start open', () => {
  it('are the current place and every folder above it, so the moved folder shows', () => {
    expect(startOpen(tree, 'acme')).toEqual(new Set(['acme', 'clients']));
  });

  it('are none at the top', () => {
    expect(startOpen(tree, null)).toEqual(new Set());
  });

  it('keep the branches already open, adding the path to the new place', () => {
    expect(startOpen(tree, 'contracts', new Set(['taxes']))).toEqual(
      new Set(['taxes', 'contracts', 'acme', 'clients']),
    );
  });
});

describe('the key of a place', () => {
  it('is the folder id for a folder and "top" for the top, and back', () => {
    expect([placeKey('acme'), placeKey(null)]).toEqual(['acme', 'top']);
    expect([placeOfKey('acme'), placeOfKey('top')]).toEqual(['acme', null]);
  });
});

describe('the line after a move', () => {
  it('names what moved and where to', () => {
    expect(movedLine('Acme Corp', tree.find('taxes')?.folder)).toBe('Moved Acme Corp to Taxes');
  });

  it('names Documents for the top', () => {
    expect(movedLine('Acme Corp', undefined)).toBe('Moved Acme Corp to Documents');
  });
});
