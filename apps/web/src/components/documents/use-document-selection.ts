'use client';

import { useMemo, useState } from 'react';
import {
  type FilteredSelection,
  type Selection,
  noSelection,
  selectionUnder,
  selectAllBox,
  selectionAfterSelectAll,
  selectionIn,
  toggled,
  without,
} from '@/document-selection';

/**
 * The documents selected on the list, among the `loaded` ids (in page state only): the selected ones still
 * listed, how the select-all box looks, and the ways to change them. A bulk action reads `selected`
 * and calls `clear` when done. A change of the tag filter (`filterChanges` counts them) drops
 * the whole selection at once.
 */
export function useDocumentSelection(loaded: readonly string[], filterChanges: number) {
  const [selection, setSelection] = useState<FilteredSelection>({
    filterChanges,
    ids: noSelection,
  });
  const selected = useMemo(
    () => selectionIn(selectionUnder(selection, filterChanges), loaded),
    [selection, filterChanges, loaded],
  );
  const change = (next: (last: Selection) => Selection) => {
    setSelection((last) => ({
      filterChanges,
      ids: next(selectionIn(selectionUnder(last, filterChanges), loaded)),
    }));
  };

  return {
    /** The ids of the selected documents still on the list. */
    selected,
    /** Whether anything is selected, which shows every row's box and the selection bar. */
    selecting: selected.size > 0,
    /** How the select-all box looks. */
    box: selectAllBox(selected, loaded),
    /** Selects the document, or drops it when selected. */
    toggle: (id: string) => {
      change((last) => toggled(last, id));
    },
    /** Selects every loaded row, or drops them all when every one is selected. */
    toggleAll: () => {
      change((last) => selectionAfterSelectAll(last, loaded));
    },
    /** Drops the documents `gone` from the selection, keeping the rest selected. */
    drop: (gone: readonly string[]) => {
      change((last) => without(last, gone));
    },
    /** Selects exactly the documents `ids` still on the list, and nothing else. */
    selectOnly: (ids: readonly string[]) => {
      change(() => new Set(ids));
    },
    /** Drops the whole selection. */
    clear: () => {
      change(() => noSelection);
    },
  };
}
