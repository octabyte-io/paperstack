import { readDay } from './date-words.js';
import { addWord, cutWords, sameName } from './edit-words.js';
import { isBuiltInKey } from './search-keys.js';
import {
  type KeyWord,
  quoted,
  readSearchWords,
  type SearchWord,
  valueText,
} from './search-words.js';

// The rules of field words: a condition on a field written as field words by the field's name, and
// the field words in the search words drawn back as conditions. Like the other menus' rules, they
// only match names against the fields, options and users they are handed: which exist is the
// api's to say.

/** The types a field can have: the api stores and checks these, field words are read by them. */
export const fieldTypes = [
  'text',
  'number',
  'user',
  'select',
  'multi_select',
  'date',
  'date_time',
  'link',
  'yes_no',
] as const;

/** One of the {@link fieldTypes}. */
export type FieldType = (typeof fieldTypes)[number];

/** A field a field word can name: its name, type and, for a select or multi-select, its options. */
export interface WordField {
  name: string;
  type: FieldType;
  options?: readonly { name: string }[];
}

/** The conditions a field condition can have, in words. */
export const conditionWords = [
  'is',
  'contains',
  'lt',
  'gt',
  'between',
  'on',
  'before',
  'after',
  'any',
  'all',
  'empty',
  'filled',
] as const;

/** One of the {@link conditionWords}. */
export type ConditionWord = (typeof conditionWords)[number];

/**
 * A condition on `field` by names: its condition and its values as written in search words (text,
 * a number, a `YYYY-MM-DD` day; a range's two ends; options by name; users as `me` or as the
 * users list writes them); none for `empty` and `filled`, `yes` or `no` for a yes/no field.
 */
export interface FieldWordCondition<Field extends WordField = WordField> {
  field: Field;
  condition: ConditionWord;
  values: readonly string[];
}

/** What a menu of field words shows: the conditions it draws, and whether some it can't. */
export interface FieldWordTicks<Field extends WordField> {
  /** Each condition a field word draws, in the order written, each once. */
  drawn: FieldWordCondition<Field>[];
  /** Whether some field words can't be drawn (shown only in the search box). */
  onlyInBox: boolean;
  /** Whether the search words hold any field word (the menu offers its Clear). */
  holdsAny: boolean;
}

/** A user a user field's word can name, by the name written for them. */
interface WordUser {
  name: string;
}

const isBuiltIn = (word: KeyWord) => !word.keyQuoted && isBuiltInKey(word.key);

/** Whether `word` is `has:` or `no:` (unquoted, any case). */
const asksFilled = (word: KeyWord) =>
  !word.keyQuoted && (sameName(word.key, 'has') || sameName(word.key, 'no'));

/** Whether `word` is on a field's key, counting toward the field word cap. */
const onFieldKey = (word: SearchWord): word is KeyWord => word.kind === 'key' && !isBuiltIn(word);

/**
 * Whether `word` is a field word: on a field's key, or `has:`/`no:` on anything but tags (a
 * field's name, maybe misspelled), each maybe with a `-`.
 */
function isFieldWord(word: SearchWord): word is KeyWord {
  if (word.kind !== 'key') return false;
  if (!isBuiltIn(word)) return true;
  if (!asksFilled(word)) return false;
  const name = word.value.trim();
  return name !== '' && (word.valueQuoted || !sameName(name, 'tag'));
}

/** A field's name as a key: bare when it reads back as that key, else quoted. */
function keyText(name: string): string {
  const bare = /^\p{L}[^\s",:]*$/u.test(name) && !isBuiltInKey(name);
  return bare ? name : quoted(name);
}

/** A field's name after `has:`/`no:`: quoted when it would read as tags (`has:"tag"`). */
const filledText = (name: string) => (sameName(name, 'tag') ? quoted(name) : valueText(name));

/** A value after a key's colon: quoted when needed, and when it starts with `//` (read as a link). */
const fieldValueText = (value: string) =>
  value.startsWith('//') ? quoted(value) : valueText(value);

/** The operator each one-value condition is written with, after the key's colon. */
const operators: Partial<Record<ConditionWord, string>> = {
  contains: '',
  on: '',
  lt: '<',
  before: '<',
  gt: '>',
  after: '>',
};

/**
 * The field words `condition` is written as, by the field's name: text "contains" `name:value`,
 * text "is" `name:=value`; a number or day "is" or "on" `name:value`, "less than" or "before"
 * `name:<value`, "more than" or "after" `name:>value`, "between" `name:a..b`; "any of" one comma
 * word, "all of" one word per value; "is empty" `no:Name`, "is filled" `has:Name`. Names and
 * values are quoted when they need to be.
 */
export function fieldWordsOf({ field, condition, values }: FieldWordCondition): string[] {
  if (condition === 'empty' || condition === 'filled') {
    return [`${condition === 'empty' ? 'no' : 'has'}:${filledText(field.name)}`];
  }
  const key = keyText(field.name);
  const [first = '', second = ''] = values;
  if (condition === 'between') return [`${key}:${first}..${second}`];
  if (condition === 'any') return [`${key}:${values.map(fieldValueText).join(',')}`];
  if (condition === 'all') return values.map((value) => `${key}:${fieldValueText(value)}`);
  const textIs = condition === 'is' && (field.type === 'text' || field.type === 'link');
  return [`${key}:${textIs ? '=' : (operators[condition] ?? '')}${fieldValueText(first)}`];
}

/** The search words `text` with `condition`'s field words added at the end, after one space. */
export function addFieldCondition(text: string, condition: FieldWordCondition): string {
  return fieldWordsOf(condition).reduce(addWord, text);
}

/** What a field word's value draws as: its condition and values, by the field's type. */
type Drawn = Pick<FieldWordCondition, 'condition' | 'values'> | undefined;

/** A word's one value, unless it is an unquoted comma list (which {@link fieldWordsOf} never writes). */
function oneValue(word: KeyWord): string | undefined {
  if (word.value.trim() === '') return undefined;
  return word.valueQuoted || !word.value.includes(',') ? word.value : undefined;
}

const isNumber = (text: string) => /^-?\d+(?:\.\d+)?$/u.test(text);

const isDay = (text: string) => readDay(text) !== undefined;

/**
 * A number's or a day's word: one value (`isOne`) plain, `<` or `>`, or a range `a..b` with both
 * ends, never reversed (`inOrder`); `words` say which conditions those are.
 */
function readCompared(
  word: KeyWord,
  isOne: (text: string) => boolean,
  inOrder: (from: string, to: string) => boolean,
  words: Record<':' | '<' | '>', ConditionWord>,
): Drawn {
  const value = oneValue(word);
  if (value === undefined || word.valueQuoted) return undefined;
  const ends = value.split('..');
  if (ends.length > 1) {
    const [from = '', to = ''] = ends;
    const range = word.op === ':' && ends.length === 2 && isOne(from) && isOne(to);
    return range && inOrder(from, to) ? { condition: 'between', values: [from, to] } : undefined;
  }
  if (!isOne(value) || (word.op !== ':' && word.op !== '<' && word.op !== '>')) return undefined;
  return { condition: words[word.op], values: [value] };
}

/** Each of a comma word's values found by `find` (any of), or none when one isn't found. */
function readPicks(word: KeyWord, find: (name: string) => string | undefined): Drawn {
  if (word.op !== ':' || word.values.length === 0) return undefined;
  const found = word.values.map(({ text }) => find(text));
  if (found.some((name) => name === undefined)) return undefined;
  return { condition: 'any', values: [...new Set(found as string[])] };
}

/** The one choice named `name` (ignoring case), by its name as listed; none if not exactly one. */
function onlyNamed(choices: readonly { name: string }[], name: string): string | undefined {
  const [first, more] = choices.filter((choice) => sameName(choice.name, name));
  return more === undefined ? first?.name : undefined;
}

/** What a field word draws as on a field of each type, or none when it isn't a written shape. */
const drawers: Record<
  FieldType,
  (word: KeyWord, field: WordField, users: readonly WordUser[]) => Drawn
> = {
  text: (word) => {
    const value = oneValue(word);
    const condition = word.op === ':' ? 'contains' : word.op === '=' ? 'is' : undefined;
    return value === undefined || condition === undefined
      ? undefined
      : { condition, values: [value] };
  },
  link: (word, field, users) => drawers.text(word, field, users),
  number: (word) =>
    readCompared(word, isNumber, (from, to) => Number(from) <= Number(to), {
      ':': 'is',
      '<': 'lt',
      '>': 'gt',
    }),
  date: (word) =>
    readCompared(word, isDay, (from, to) => from <= to, { ':': 'on', '<': 'before', '>': 'after' }),
  date_time: (word, field, users) => drawers.date(word, field, users),
  yes_no: (word) => {
    const answer = oneValue(word)?.toLowerCase();
    const fits = word.op === ':' && (answer === 'yes' || answer === 'no');
    return fits ? { condition: 'is', values: [answer] } : undefined;
  },
  select: (word, field) => readPicks(word, (name) => onlyNamed(field.options ?? [], name)),
  multi_select: (word, field, users) => drawers.select(word, field, users),
  user: (word, _field, users) =>
    readPicks(word, (name) => (sameName(name, 'me') ? 'me' : onlyNamed(users, name))),
};

/** The condition a field word draws as, matched against `fields` and `users`; none if it can't. */
function drawWord<Field extends WordField>(
  word: KeyWord,
  fields: readonly Field[],
  users: readonly WordUser[],
): FieldWordCondition<Field> | undefined {
  if (word.negated || word.unclosed) return undefined;
  if (asksFilled(word)) {
    const field = fields.find(({ name }) => sameName(name, word.value.trim()));
    if (word.op !== ':' || !field) return undefined;
    return { field, condition: sameName(word.key, 'no') ? 'empty' : 'filled', values: [] };
  }
  const field = fields.find(({ name }) => sameName(name, word.key));
  const drawn = field && drawers[field.type](word, field, users);
  return field && drawn && { field, ...drawn };
}

/**
 * The field words drawn in the search words `text`, each as the condition {@link fieldWordsOf}
 * writes it as, matched against the organization's `fields` (their options too) and `users` by
 * name, ignoring case. A field word of another shape, a `-` word, or one naming a field, option
 * or user not handed in is never drawn: it is only in the search box.
 */
export function readFieldWords<Field extends WordField>(
  text: string,
  fields: readonly Field[],
  users: readonly WordUser[],
): FieldWordTicks<Field> {
  const words = readSearchWords(text).filter(isFieldWord);
  const drawn: FieldWordCondition<Field>[] = [];
  const written = new Set<string>();
  let onlyInBox = false;
  for (const word of words) {
    const condition = drawWord(word, fields, users);
    const as = condition && fieldWordsOf(condition).join(' ');
    if (condition === undefined || as === undefined) onlyInBox = true;
    else if (!written.has(as)) {
      written.add(as);
      drawn.push(condition);
    }
  }
  return { drawn, onlyInBox, holdsAny: words.length > 0 };
}

/**
 * The search words `text` with every field word drawing as `condition` (one that was drawn) cut out
 * wherever it sits; every other word stays as typed.
 */
export function removeFieldCondition(
  text: string,
  condition: FieldWordCondition,
  fields: readonly WordField[],
  users: readonly WordUser[],
): string {
  const removed = fieldWordsOf(condition).join(' ');
  return cutWords(text, (word) => {
    if (!isFieldWord(word)) return false;
    const drawn = drawWord(word, fields, users);
    return drawn !== undefined && fieldWordsOf(drawn).join(' ') === removed;
  });
}

/** The search words `text` with every field word cut out, `-` words and undrawable ones too. */
export function clearFieldWords(text: string): string {
  return cutWords(text, isFieldWord);
}

/** How many field words the search words `text` hold, for the field word cap. */
export function fieldWordCount(text: string): number {
  return readSearchWords(text).filter(onFieldKey).length;
}
