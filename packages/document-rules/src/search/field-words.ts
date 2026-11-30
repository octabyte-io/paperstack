import type { KeyWord } from '@paperstack/search-words';
import type { FieldType } from '@paperstack/search-words';
import { type Read, readLinkText, readValue, readWholeLink } from '../field-filter.js';
import type { ValueMatch } from '../value-match.js';
import { momentsOf, readDays } from './date-words.js';
import {
  fieldKey,
  type KeyReading,
  listedNames,
  type SearchField,
  type WordProblem,
} from './key-reading.js';
import { type Asker, findEach, uniqueById } from './names.js';
import { type RangeEnds, readRange } from './ranges.js';
import type { SearchValue } from './understood-words.js';
import { usersOf } from './users.js';

// What a field word's value means (`customer:acme`, `amount:>=100`, `paid:yes`), by the field's
// type: each value is checked by the same rules a value is saved and filtered with, and read into
// what the field's value must match. A value that doesn't fit is a problem, never a thrown `400`.

/** What a field word's value reads as: its echo and what the value must match, or its problem. */
type FieldReading = { value: SearchValue; match: ValueMatch } | WordProblem;

type ValueReader = (
  word: KeyWord,
  field: SearchField,
  asker: Asker,
) => FieldReading | Promise<FieldReading>;

/** A value that doesn't fit the field. */
const wrong: FieldReading = { problem: 'wrong_value' };

/**
 * A text or link value: plain, contained in the value, `:=` the whole value, both ignoring case.
 * A comma is part of the value. `read` checks each by the type's own rules.
 */
const textReader =
  (type: 'text' | 'link', read: Record<'is' | 'contains', (sent: string) => Read>): ValueReader =>
  (word) => {
    const match = word.op === ':' ? 'contains' : word.op === '=' ? 'is' : undefined;
    if (match === undefined) return wrong;
    const got = read[match](word.value);
    if ('refusal' in got) return wrong;
    return {
      value: { kind: 'text', match, value: got.value },
      match: { type, kind: match, value: got.value },
    };
  };

/** A number by a number field's own rule, or `undefined` when it isn't one. */
const numberOf = (text: string): string | undefined => {
  const got = readValue('number', text);
  return 'refusal' in got ? undefined : got.value;
};

/** A range of numbers keeping both ends, `null` for an open end; never reversed. */
function numberRange({ from, to }: RangeEnds<string>): FieldReading {
  const value: SearchValue = { kind: 'number_range', from, to };
  const compare = (op: '<=' | '>=', number: string): FieldReading => ({
    value,
    match: { type: 'number', kind: 'compare', op, value: number },
  });
  if (to === null) return from === null ? wrong : compare('>=', from);
  if (from === null) return compare('<=', to);
  if (Number(from) > Number(to)) return wrong;
  return { value, match: { type: 'number', kind: 'between', from, to } };
}

/** A number: plain or `:=` is it, `>`, `<`, `>=`, `<=` compare, `a..b` a range. */
const readNumber: ValueReader = (word) => {
  const range = readRange(word.value, numberOf);
  if (range !== 'none') return range !== undefined && word.op === ':' ? numberRange(range) : wrong;
  const number = numberOf(word.value);
  if (number === undefined) return wrong;
  const op = word.op === ':' ? '=' : word.op;
  return {
    value: { kind: 'number', op, value: number },
    match: { type: 'number', kind: 'compare', op, value: number },
  };
};

/** A yes/no answer: `yes` or `no`, ignoring case. */
const readYesNo: ValueReader = (word) => {
  const answer = word.value.trim().toLowerCase();
  if ((word.op !== ':' && word.op !== '=') || (answer !== 'yes' && answer !== 'no')) {
    return wrong;
  }
  const value = answer === 'yes';
  return { value: { kind: 'yes_no', value }, match: { type: 'yes_no', kind: 'yes_no', value } };
};

/**
 * A date or date and time: on the day, month or year named (plain or `:=`), compared with `>`,
 * `<`, `>=`, `<=`, or a range `a..b` (see `readDays`); its days judged in the asker's zone.
 */
const readDate: ValueReader = (word, field, { timeZone }) => {
  const days = readDays(word.value, word.op);
  if (days === undefined || (field.type !== 'date' && field.type !== 'date_time')) return wrong;
  return {
    value: { kind: 'dates', ...momentsOf(days, timeZone) },
    match: { type: field.type, kind: 'days', ...days },
  };
};

/**
 * A select or multi-select: an option's name, ignoring case, or a comma list of them (any of),
 * plain or `:=` alike. A name the field has no option called is `unknown_value`; a wrong value
 * comes with its first option's name as an example.
 */
const readOptions: ValueReader = async (word, field, { names: lookUp }) => {
  if (field.type !== 'select' && field.type !== 'multi_select') return wrong;
  const names = listedNames(word);
  if (!Array.isArray(names)) {
    const [example] = names.problem === 'wrong_value' ? await lookUp.optionNames(field.id) : [];
    return example === undefined ? names : { ...names, example };
  }
  const found = await findEach(
    names,
    (name) => lookUp.optionNamed(field.id, name),
    () => lookUp.optionNames(field.id),
  );
  if (!Array.isArray(found)) return found;
  const options = uniqueById(found);
  return {
    value: { kind: 'options', options },
    match: { type: field.type, kind: 'any', ids: options.map((option) => option.id) },
  };
};

/** A people field: the users named as `by:` takes them (any of). */
const readUsers: ValueReader = async (word, _field, asker) => {
  const read = await usersOf(word, asker);
  if ('problem' in read) return read;
  return {
    value: { kind: 'people', people: read.users },
    match: { type: 'user', kind: 'any', ids: read.users.map((user) => user.id) },
  };
};

/** Each field type's value reader. */
const valueReaders: Record<FieldType, ValueReader> = {
  text: textReader('text', {
    contains: (sent) => readValue('text', sent),
    is: (sent) => readValue('text', sent),
  }),
  link: textReader('link', { contains: readLinkText, is: readWholeLink }),
  number: readNumber,
  yes_no: readYesNo,
  date: readDate,
  date_time: readDate,
  select: readOptions,
  multi_select: readOptions,
  user: readUsers,
};

/**
 * What `word` means for `field`, which its key names: the field's key and the condition its value
 * reads as, a date and time's days judged in the asker's zone. Nothing typed is `missing_value`, a
 * value that doesn't fit the field's type `wrong_value`, a name that isn't found `unknown_value`.
 */
export async function readFieldWord(
  word: KeyWord,
  field: SearchField,
  asker: Asker,
): Promise<KeyReading> {
  const key = fieldKey(field);
  if (word.value.trim() === '') return { problem: 'missing_value', key };
  const reading = await valueReaders[field.type](word, field, asker);
  if ('problem' in reading) return { ...reading, key };
  const { timeZone } = asker;
  return {
    key,
    value: reading.value,
    condition: { on: 'field', fieldId: field.id, match: reading.match, timeZone, not: false },
  };
}
