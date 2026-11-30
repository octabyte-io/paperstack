import type { FieldWordCondition } from '@paperstack/search-words';
import { typedValues } from './condition-choices';
import { type Field, hasOptions } from './field-list';
import type { FieldCondition } from './filter-address';
import type { ListedUser } from './user-list';

// Between the field conditions the walk builds (fields, options and users by id, as the Documents
// filter's address holds them) and field words (by name, users by email, as search words write
// them).

/** A value a field condition names by id, with the name its field word writes for it. */
interface NamedValue {
  id: string;
  name: string;
}

/**
 * The values a condition on `field` names by id, each with the name its field word writes: a
 * select's options by name, a user field's users by email (which names one user only) and `me` as
 * `me`. None for the other types, whose values are written as they are.
 */
function namedValues(
  field: Field,
  users: readonly ListedUser[],
): readonly NamedValue[] | undefined {
  if (hasOptions(field)) return field.options;
  if (field.type !== 'user') return undefined;
  return [{ id: 'me', name: 'me' }, ...users.map(({ id, email }) => ({ id, name: email }))];
}

/** The users a field word can name, by the email it writes for each. */
export const wordUsers = (users: readonly ListedUser[]) =>
  users.map(({ email }) => ({ name: email }));

/**
 * `condition` by names, to be written as field words: its field from `fields`, its options by
 * name and its users by email from `users` (`me` kept); none when one of them isn't found.
 */
export function wordCondition(
  condition: FieldCondition,
  fields: readonly Field[],
  users: readonly ListedUser[],
): FieldWordCondition<Field> | undefined {
  const field = fields.find(({ id }) => id === condition.fieldId);
  if (!field) return undefined;
  const named = namedValues(field, users);
  const values = typedValues(condition).map((id) =>
    named ? named.find((value) => value.id === id)?.name : id,
  );
  if (values.some((value) => value === undefined)) return undefined;
  return { field, condition: condition.condition, values: values as string[] };
}

/**
 * The field condition a drawn field word is (its options and users by id, `me` kept), as the
 * walk would have built it, so its chip reads as the Documents filter's does.
 */
export function drawnCondition(
  { field, condition, values }: FieldWordCondition<Field>,
  users: readonly ListedUser[],
): FieldCondition {
  const named = namedValues(field, users);
  const ids = values.map((name) => named?.find((value) => value.name === name)?.id ?? name);
  return { fieldId: field.id, condition, value: ids.length === 0 ? undefined : ids.join(',') };
}
