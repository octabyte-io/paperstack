/**
 * The documents selected on the list for a bulk action: their ids, kept in page state only (never in
 * the address). Rows loaded later by Show more start unselected.
 */
export type Selection = ReadonlySet<string>;

/** Nothing selected. */
export const noSelection: Selection = new Set();

/**
 * The selection with how many times the page's tag filter had changed when it was made
 * (`filterChanges`): a filter change drops it, so no one acts on documents they can no longer
 * see.
 */
export interface FilteredSelection {
  filterChanges: number;
  ids: Selection;
}

/** The ids of `selection` still in force once the filter has changed `filterChanges` times. */
export const selectionUnder = (selection: FilteredSelection, filterChanges: number): Selection =>
  selection.filterChanges === filterChanges ? selection.ids : noSelection;

/** How the select-all box looks: no tick, a dash while some loaded rows are selected, or a tick. */
export type SelectAllBox = 'empty' | 'dash' | 'ticked';

/** `selection` with `id` selected, or dropped when it was selected already. */
export function toggled(selection: Selection, id: string): Selection {
  const next = new Set(selection);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** `selection` without the documents `gone`, such as those someone else removed meanwhile. */
export function without(selection: Selection, gone: readonly string[]): Selection {
  return new Set([...selection].filter((id) => !gone.includes(id)));
}

/** The selected documents among the `loaded` rows: a document that left the list no longer counts. */
export function selectionIn(selection: Selection, loaded: readonly string[]): Selection {
  return new Set(loaded.filter((id) => selection.has(id)));
}

/** The select-all box for `selection` over the `loaded` rows. */
export function selectAllBox(selection: Selection, loaded: readonly string[]): SelectAllBox {
  const selected = selectionIn(selection, loaded).size;
  if (selected === 0) return 'empty';
  return selected === loaded.length ? 'ticked' : 'dash';
}

/**
 * The selection after a click on the select-all box: every loaded row (only those), or nothing
 * when every loaded row was selected already.
 */
export function selectionAfterSelectAll(
  selection: Selection,
  loaded: readonly string[],
): Selection {
  return selectAllBox(selection, loaded) === 'ticked' ? noSelection : new Set(loaded);
}

/** The count in the selection bar, such as "6 selected". */
export function selectedCount(count: number): string {
  return `${String(count)} selected`;
}
