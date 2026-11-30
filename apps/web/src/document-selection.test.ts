import { describe, expect, it } from 'vitest';
import {
  noSelection,
  selectionUnder,
  selectAllBox,
  selectedCount,
  selectionAfterSelectAll,
  selectionIn,
  toggled,
  without,
} from './document-selection';

const loaded = ['d5', 'd4', 'd3'];

describe('selecting documents on the list', () => {
  it('starts with nothing selected', () => {
    expect(selectionIn(noSelection, loaded).size).toBe(0);
    expect(selectAllBox(noSelection, loaded)).toBe('empty');
  });

  it('selects a row on a tick and drops it on a second tick', () => {
    const selected = toggled(noSelection, 'd4');
    expect([...selected]).toEqual(['d4']);

    expect(toggled(selected, 'd4').size).toBe(0);
  });

  it('keeps earlier selected rows when another row is ticked', () => {
    const selected = toggled(toggled(noSelection, 'd4'), 'd3');

    expect([...selected].sort()).toEqual(['d3', 'd4']);
  });
});

describe('the select-all box', () => {
  it('shows a dash while only some loaded rows are selected', () => {
    expect(selectAllBox(new Set(['d4']), loaded)).toBe('dash');
  });

  it('shows a tick when every loaded row is selected', () => {
    expect(selectAllBox(new Set(['d5', 'd4', 'd3']), loaded)).toBe('ticked');
  });

  it('selects every loaded row, and only those, from nothing or from a dash', () => {
    expect([...selectionAfterSelectAll(noSelection, loaded)].sort()).toEqual(['d3', 'd4', 'd5']);
    expect([...selectionAfterSelectAll(new Set(['d4']), loaded)].sort()).toEqual([
      'd3',
      'd4',
      'd5',
    ]);
  });

  it('drops the whole selection when every loaded row is already selected', () => {
    expect(selectionAfterSelectAll(new Set(loaded), loaded).size).toBe(0);
  });

  it('turns a tick into a dash after Show more, the new rows unselected and the old ones kept', () => {
    const all = selectionAfterSelectAll(noSelection, loaded);
    const afterShowMore = [...loaded, 'd2', 'd1'];

    expect(selectAllBox(all, afterShowMore)).toBe('dash');
    expect([...selectionIn(all, afterShowMore)].sort()).toEqual(['d3', 'd4', 'd5']);
  });

  it('shows empty when no rows are loaded', () => {
    expect(selectAllBox(noSelection, [])).toBe('empty');
  });
});

describe('a selected document that leaves the list', () => {
  it('no longer counts as selected, for example once it is moved to the trash', () => {
    const selected = new Set(['d5', 'd4']);

    expect([...selectionIn(selected, ['d5', 'd3'])]).toEqual(['d5']);
    expect(selectAllBox(selected, ['d5'])).toBe('ticked');
  });
});

describe('the count in the selection bar', () => {
  it('reads "1 selected" and "6 selected"', () => {
    expect(selectedCount(1)).toBe('1 selected');
    expect(selectedCount(6)).toBe('6 selected');
  });
});

describe('selected documents someone else removed meanwhile', () => {
  it('leave the selection, and the rest stay selected', () => {
    const selected = new Set(['d5', 'd4', 'd3']);

    expect([...without(selected, ['d4', 'd9'])]).toEqual(['d5', 'd3']);
  });
});

describe('a change of the tag filter', () => {
  it('drops the whole selection, so nothing hidden by the new filter stays selected', () => {
    const selected = { filterChanges: 0, ids: new Set(['d5', 'd4']) };

    expect([...selectionUnder(selected, 0)]).toEqual(['d5', 'd4']);
    expect(selectionUnder(selected, 1).size).toBe(0);
  });
});
