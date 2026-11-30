import { tagBoxKey } from './document-tags';
import type { Field } from './field-list';
import type { FieldCondition } from './filter-address';
import { filterFullNote, filterPartsFullNote, filterPartsMax, filterTagsMax } from './tag-limits';
import { tidyName } from './named-items';
import type { DocumentTag } from './tag-line';

// The filter field above the documents list: what it suggests while typing, what it says, and what its keys
// do. The filter itself (tags and field conditions) lives in the page address (see
// `filter-address.ts`).

/** The suggestions menu: its header, the tags to offer, and a line saying why there are none. */
interface FilterMenu {
  header: string;
  tags: readonly DocumentTag[];
  note?: string;
}

/**
 * The suggestions menu for `tags` found for `typed` with `chosen` tags and `conditions` field
 * conditions already in the filter: the first tag shows the documents with it, later ones narrow
 * the list down. With none to offer it says why: every tag is chosen, nothing matches, the
 * organization has no tags, or the filter already has the most tags it can (alone, or with the
 * field conditions).
 */
export function filterMenu({
  typed,
  chosen,
  conditions = 0,
  tags,
}: {
  typed: string;
  chosen: number;
  conditions?: number;
  tags: readonly DocumentTag[];
}): FilterMenu {
  const header =
    chosen + conditions === 0
      ? 'Show documents with this tag'
      : 'Narrow down: documents must have every tag';
  if (chosen >= filterTagsMax) {
    return { header, tags: [], note: filterFullNote };
  }
  if (chosen + conditions >= filterPartsMax) {
    return { header, tags: [], note: filterPartsFullNote };
  }
  if (tags.length > 0) return { header, tags };
  if (tidyName(typed) !== '') return { header, tags, note: 'No matching tags' };
  return { header, tags, note: chosen === 0 ? 'No tags yet' : 'No more tags' };
}

/**
 * The field's placeholder: "Filter by tag or field…" when empty, "Add a tag or field…" once
 * anything is in the filter.
 */
export const filterPlaceholder = (chosen: number): string =>
  chosen === 0 ? 'Filter by tag or field…' : 'Add a tag or field…';

/**
 * What `key` does in the filter field: ↑ and ↓ move through the suggestions (the tags, then the
 * `fields`), Enter chooses the one moved to (a field starts building a condition on it), one Backspace in the empty field takes the last chip out (the field conditions' chips
 * follow the tags'), Esc closes the suggestions. Any other key just types.
 */
export function filterFieldKey(
  key: string,
  field: {
    typed: string;
    matches: readonly DocumentTag[];
    active: number;
    chosen: readonly DocumentTag[];
    conditions?: readonly FieldCondition[];
    fields?: readonly Field[];
  },
) {
  const fields = field.fields ?? [];
  const offered = field.matches.length + fields.length;
  if (key === 'ArrowDown') {
    return { kind: 'move', active: Math.max(0, Math.min(field.active + 1, offered - 1)) } as const;
  }
  const picked = fields[field.active - field.matches.length];
  if (key === 'Enter' && picked) return { kind: 'pickField', field: picked } as const;
  const lastCondition = field.conditions?.at(-1);
  if (key === 'Backspace' && field.typed === '' && lastCondition) {
    return { kind: 'removeCondition', condition: lastCondition } as const;
  }
  return tagBoxKey(key, { ...field, creates: false, shown: field.chosen });
}

/**
 * What `key` does while the filter field lists a field's conditions: ↑ and ↓ move through the
 * `count` conditions, Enter chooses the one at `active`, Esc or Backspace in the empty field goes
 * back to the suggestions. Any other key just types.
 */
export function conditionStepKey(
  key: string,
  step: { typed: string; active: number; count: number },
) {
  switch (key) {
    case 'ArrowDown':
      return { kind: 'move', active: Math.min(step.active + 1, step.count - 1) } as const;
    case 'ArrowUp':
      return { kind: 'move', active: Math.max(step.active - 1, 0) } as const;
    case 'Enter':
      return { kind: 'pick', active: step.active } as const;
    case 'Escape':
      return { kind: 'back' } as const;
    case 'Backspace':
      return step.typed === '' ? ({ kind: 'back' } as const) : ({ kind: 'none' } as const);
    default:
      return { kind: 'none' } as const;
  }
}
