import type { Document, DocumentPage } from './document-list';
import { filterFullNote, filterPartsFullNote, filterPartsMax, filterTagsMax } from './tag-limits';

// The documents list's tag filter: choosing and dropping tags, and which rows still match. The page
// address carries it with the rest of the filter (see `filter-address.ts`).

/** What choosing a tag does to the filter: nothing, nothing with a note, or a new list. */
type FilterChoice =
  { kind: 'same' } | { kind: 'full'; note: string } | { kind: 'changed'; tagIds: string[] };

/**
 * The filter `tagIds` (beside `conditions` field conditions) after choosing `tagId`: the same for a
 * tag already in it, full (with the note) when it has the most tags it can, or the most tags and
 * field conditions together, else with the tag added at the end.
 */
export function filterAfterChoosing(
  tagIds: readonly string[],
  tagId: string,
  conditions = 0,
): FilterChoice {
  if (tagIds.includes(tagId)) return { kind: 'same' };
  if (tagIds.length >= filterTagsMax) return { kind: 'full', note: filterFullNote };
  if (tagIds.length + conditions >= filterPartsMax)
    return { kind: 'full', note: filterPartsFullNote };
  return { kind: 'changed', tagIds: [...tagIds, tagId] };
}

/** The chosen tags without `tagId`. */
export const withoutFilterTag = (tagIds: readonly string[], tagId: string): string[] =>
  tagIds.filter((id) => id !== tagId);

/** Whether `document` has every tag of the filter `tagIds` (any document, unfiltered). */
export const matchesFilter = (document: Document, tagIds: readonly string[]): boolean =>
  tagIds.every((tagId) => document.tags.some(({ id }) => id === tagId));

/**
 * The list without the rows that stopped matching the filter `tagIds` (after a tag change), which
 * leave once nothing is picked; the same list when every row still matches.
 */
export function withoutUnmatched(shown: DocumentPage, tagIds: readonly string[]): DocumentPage {
  const items = shown.items.filter((document) => matchesFilter(document, tagIds));
  return items.length === shown.items.length ? shown : { ...shown, items };
}
