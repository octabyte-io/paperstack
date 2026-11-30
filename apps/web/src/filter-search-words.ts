import { addFieldCondition, type FieldWordCondition, tickValue } from '@paperstack/search-words';
import type { Field } from './field-list';
import type { FieldCondition } from './filter-address';
import { wordCondition } from './search-field-words';
import type { ListedUser } from './user-list';

// The Documents filter (tags and field conditions, by id) as search words (by name, users by
// email), so it can be opened in search across every folder.

/** The Documents filter in use: its tags, then its field conditions, each in order. */
interface ShownFilter {
  tags: readonly { name: string }[];
  conditions: readonly FieldCondition[];
}

/**
 * The search words `filter` is: each tag as the Tags menu writes it (`tag:<name>`), then each field
 * condition as the Fields menu writes it, naming fields, options and users from `fields` and
 * `users`. None when a condition names one of them that isn't there: it is never left out silently.
 */
export function filterSearchWords(
  { tags, conditions }: ShownFilter,
  fields: readonly Field[],
  users: readonly ListedUser[],
): string | undefined {
  const tagWords = tags.reduce((text, { name }) => tickValue(text, 'tag', name), '');
  const named = conditions.map((condition) => wordCondition(condition, fields, users));
  if (named.some((condition) => condition === undefined)) return undefined;
  return (named as FieldWordCondition[]).reduce(addFieldCondition, tagWords);
}
