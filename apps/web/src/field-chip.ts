import { showDay } from './date-value';
import { type Field, type FieldType, hasOptions } from './field-list';
import { type ConditionWord, type FieldCondition, takesList } from './filter-address';
import { showNumber } from './number-value';
import type { ListedUser } from './user-list';

// What a field condition's grey chip reads, in plain words: "Vendor is Acme", "Amount between 1,000
// and 5,000", "Vendor is empty". The field is named from the field list and users from the users
// list, so a rename shows at once.
// Each field type plugs in how it shows one value (and whether a value holds several picks); the
// condition words read the same for every type.

/**
 * One piece of a chip's value as it shows: words, such as a value or the ", " and " or " between
 * values; a deactivated user is marked so the chip can show them with the deactivated look.
 */
export interface ValuePiece {
  text: string;
  deactivated?: true;
}

/**
 * How a field type shows on a chip: `show` turns one value into a piece, given the field (to name
 * its options) and the user list (to name users); `holdsMany` says whether a value holds
 * several picks, so `any` reads "has" rather than "is".
 */
interface ChipKind {
  show: (value: string, field: Field, users: readonly ListedUser[]) => ValuePiece;
  holdsMany?: (field: Field) => boolean;
}

/** An option of `field` by its name, from the field list, so a rename shows at once. */
const optionName = (value: string, field: Field): ValuePiece => ({
  text: hasOptions(field)
    ? (field.options.find(({ id }) => id === value)?.name ?? 'a removed option')
    : value,
});

/**
 * A user by their name, from the user list so a rename shows at once: `me` reads "me" (whoever
 * reads it), and someone the list doesn't hold "a teammate".
 */
function userName(value: string, users: readonly ListedUser[]): ValuePiece {
  if (value === 'me') return { text: 'me' };
  const user = users.find(({ id }) => id === value);
  if (!user) return { text: 'a teammate' };
  return user.deactivated ? { text: user.name, deactivated: true } : { text: user.name };
}

/** Shows a value as it is written. */
const asWritten = (value: string): ValuePiece => ({ text: value });

/** How each field type shows on a chip. */
const chipKinds: Record<FieldType, ChipKind> = {
  text: { show: asWritten },
  number: { show: (value) => ({ text: showNumber(value) }) },
  user: {
    show: (value, _field, users) => userName(value, users),
    holdsMany: (field) => 'allowMultiple' in field && field.allowMultiple,
  },
  select: { show: optionName },
  multi_select: { show: optionName, holdsMany: () => true },
  date: { show: (value) => ({ text: showDay(value) }) },
  /** A date and time condition takes days, judged in the viewer's zone: shown as days. */
  date_time: { show: (value) => ({ text: showDay(value) }) },
  link: { show: asWritten },
  yes_no: { show: asWritten },
};

/** `items` as a list in words: "A", "A or B", "A, B or C" (with `and` for "and"). */
function inWords(items: readonly ValuePiece[], last: 'or' | 'and'): ValuePiece[] {
  return items.flatMap((item, index) => {
    if (index === 0) return [item];
    return [{ text: index === items.length - 1 ? ` ${last} ` : ', ' }, item];
  });
}

/** How a condition reads after the field's name: its words, then its values as they show (if any). */
interface ConditionPhrase {
  said: string;
  pieces?: ValuePiece[];
}

const none: ValuePiece = { text: '' };

/** How each condition reads after the field's name, given its values as they show. */
const conditionPhrases: Record<ConditionWord, (values: readonly ValuePiece[]) => ConditionPhrase> =
  {
    is: ([value = none]) => ({ said: 'is', pieces: [value] }),
    contains: ([value = none]) => ({ said: 'contains', pieces: [value] }),
    lt: ([value = none]) => ({ said: 'less than', pieces: [value] }),
    gt: ([value = none]) => ({ said: 'more than', pieces: [value] }),
    between: ([from = none, to = none]) => ({
      said: 'between',
      pieces: [from, { text: ' and ' }, to],
    }),
    on: ([value = none]) => ({ said: 'on', pieces: [value] }),
    before: ([value = none]) => ({ said: 'before', pieces: [value] }),
    after: ([value = none]) => ({ said: 'after', pieces: [value] }),
    any: (values) => ({ said: 'is', pieces: inWords(values, 'or') }),
    all: (values) => ({ said: 'has', pieces: inWords(values, 'and') }),
    empty: () => ({ said: 'is empty' }),
    filled: () => ({ said: 'has a value' }),
  };

/**
 * The chip's words in parts, so each part can be changed on its own: the field's name, the
 * condition as it reads ("before") and its values as they show ("31 Oct"; none for `empty` and
 * `filled`), in words (`value`) and as pieces (`pieces`, marking deactivated users).
 */
export interface ChipParts extends ConditionPhrase {
  name: string;
  value?: string;
}

/** `phrase` with its value in words too. */
const withValue = (name: string, phrase: ConditionPhrase): ChipParts =>
  phrase.pieces === undefined
    ? { name, ...phrase }
    : { name, ...phrase, value: phrase.pieces.map(({ text }) => text).join('') };

/**
 * The parts of the chip of `condition`, naming its field from `fields` (the organization's field
 * list) and showing its values as the field's type shows them, users named from `users` (the
 * organization's users, deactivated ones too).
 */
export function chipParts(
  fields: readonly Field[],
  condition: FieldCondition,
  users: readonly ListedUser[] = [],
): ChipParts {
  const field = fields.find(({ id }) => id === condition.fieldId);
  const name = field?.name ?? 'Unknown field';
  const written = condition.value === undefined ? [] : [condition.value];
  const values = takesList(condition.condition)
    ? written.flatMap((value) => value.split(','))
    : written;
  if (!field) return withValue(name, conditionPhrases[condition.condition](values.map(asWritten)));
  const kind = chipKinds[field.type];
  const shown = values.map((value) => kind.show(value, field, users));
  const phrase = conditionPhrases[condition.condition](shown);
  if (condition.condition === 'any' && kind.holdsMany?.(field))
    return withValue(name, { ...phrase, said: 'has' });
  // A yes/no field never set is "not set", as its condition reads: "No" is an answer too.
  if (condition.condition === 'empty' && field.type === 'yes_no')
    return withValue(name, { said: 'is not set' });
  return withValue(name, phrase);
}

/** The words on the chip of `condition`, its parts in one line: "Vendor is Acme". */
export function chipText(
  fields: readonly Field[],
  condition: FieldCondition,
  users: readonly ListedUser[] = [],
): string {
  const { name, said, value } = chipParts(fields, condition, users);
  return value === undefined ? `${name} ${said}` : `${name} ${said} ${value}`;
}
