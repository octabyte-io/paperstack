import { linkRule } from '@paperstack/link-rule';
import { dayOf } from './date-value';
import type { Field, FieldType } from './field-list';
import { readValue } from './field-values';
import { type ConditionWord, type FieldCondition, takesList } from './filter-address';
import { tidyName } from './named-items';
import {
  filterConditionsFullNote,
  filterConditionsMax,
  filterPartsFullNote,
  filterPartsMax,
} from './tag-limits';

// Building a condition in the filter field: which fields it offers, the conditions each field's
// type offers, what value each one takes, and the condition the typed value makes. Each field type
// plugs in its own conditions.

/**
 * What a condition takes as its value: nothing (`empty`, `filled`, or a yes/no answer fixed by the
 * choice), one value, the two ends of a range (`between`), one day or two (`between`) picked in the
 * calendar, users picked from a teammate search or options ticked in a checklist (`any`, `all`).
 * The field's type picks the box: text or number.
 */
type Takes = 'nothing' | 'one' | 'range' | 'day' | 'days' | 'users' | 'options';

/** A condition that takes a value: what its value step asks for. */
export type ValueChoice = ConditionChoice & { takes: Exclude<Takes, 'nothing'> };

/**
 * One condition a field offers: its word in the address, how it reads, and the value it takes; a
 * choice taking nothing may carry its value itself (yes/no's "is yes" is `is` with `yes`).
 */
export interface ConditionChoice {
  word: ConditionWord;
  label: string;
  takes: Takes;
  value?: string;
}

/** What tells `choice` apart from the field's other choices: its word, and its value if it carries one. */
export const choiceKey = (choice: ConditionChoice): string =>
  choice.value === undefined ? choice.word : `${choice.word}:${choice.value}`;

const is: ConditionChoice = { word: 'is', label: 'is', takes: 'one' };
const isEmpty: ConditionChoice = { word: 'empty', label: 'is empty', takes: 'nothing' };
const hasValue: ConditionChoice = { word: 'filled', label: 'has a value', takes: 'nothing' };

/** The conditions a field holding one pick offers, and those a field holding several offers. */
const pickOne = (takes: 'users' | 'options'): readonly ConditionChoice[] => [
  { word: 'any', label: 'is any of', takes },
  isEmpty,
  hasValue,
];
const pickMany = (takes: 'users' | 'options'): readonly ConditionChoice[] => [
  { word: 'any', label: 'has any of', takes },
  { word: 'all', label: 'has all of', takes },
  isEmpty,
  hasValue,
];

/** The conditions on a text or link field. */
const textChoices: readonly ConditionChoice[] = [
  is,
  { word: 'contains', label: 'contains', takes: 'one' },
  isEmpty,
  hasValue,
];

/** The conditions on a date or date and time field, each taking days. */
const dayChoices: readonly ConditionChoice[] = [
  { word: 'on', label: 'on', takes: 'day' },
  { word: 'before', label: 'before', takes: 'day' },
  { word: 'after', label: 'after', takes: 'day' },
  { word: 'between', label: 'between', takes: 'days' },
  isEmpty,
  hasValue,
];

/** The conditions each field type offers, in the order they are listed. */
const choicesByType: Partial<Record<FieldType, readonly ConditionChoice[]>> = {
  text: textChoices,
  link: textChoices,
  number: [
    is,
    { word: 'lt', label: 'less than', takes: 'one' },
    { word: 'gt', label: 'more than', takes: 'one' },
    { word: 'between', label: 'between', takes: 'range' },
    isEmpty,
    hasValue,
  ],
  date: dayChoices,
  date_time: dayChoices,
  /** The three answers kept apart: "is no" never finds a field never set. */
  yes_no: [
    { word: 'is', label: 'is yes', takes: 'nothing', value: 'yes' },
    { word: 'is', label: 'is no', takes: 'nothing', value: 'no' },
    { word: 'empty', label: 'is not set', takes: 'nothing' },
  ],
  select: pickOne('options'),
  multi_select: pickMany('options'),
};

/** The conditions a one-user field offers, and those a many-user one offers. */
const oneUser = pickOne('users');
const manyUsers = pickMany('users');

/** The conditions `field` offers, in order. */
export function conditionChoices(field: Field): readonly ConditionChoice[] {
  if (field.type === 'user') return field.allowMultiple ? manyUsers : oneUser;
  return choicesByType[field.type] ?? [];
}

/** Whether `choice` takes a value, and so has a value step. */
export const takesValue = (choice: ConditionChoice): choice is ValueChoice =>
  choice.takes !== 'nothing';

/**
 * The fields the filter field offers for `typed`: in the field list's order, those whose name holds
 * it (case ignored) and whose type offers conditions. A field already in the filter is offered too:
 * picking it opens its chip.
 */
export function matchingFields(fields: readonly Field[], typed: string): Field[] {
  const name = tidyName(typed).toLowerCase();
  return fields.filter(
    (field) => conditionChoices(field).length > 0 && field.name.toLowerCase().includes(name),
  );
}

/**
 * Why no more conditions can be added to a filter of `tags` tags and `conditions` conditions (the
 * most conditions, or the most tags and conditions together), or `undefined` when one can.
 */
export function conditionsFullNote(tags: number, conditions: number): string | undefined {
  if (conditions >= filterConditionsMax) return filterConditionsFullNote;
  if (tags + conditions >= filterPartsMax) return filterPartsFullNote;
  return undefined;
}

/** What the typed values make: the condition to add, or why not. */
type ConditionOutcome = { kind: 'condition'; condition: FieldCondition } | { problem: string };

/**
 * Link text to look for, as the api reads it: a whole link (`is`) as the full address the shared
 * link rule saves when it takes it (`acme.com` is `https://acme.com`), else as typed, so `contains`
 * finds any part of an address.
 */
function readLinkText(word: ConditionWord, typed: string): { value: string } | { problem: string } {
  const text = typed.trim();
  if (text === '') return { problem: 'Needs a value.' };
  const full = word === 'is' ? linkRule.safeParse(text) : undefined;
  return { value: full?.success ? full.data : text };
}

/** One typed value of `field` for the condition `word`, read as the api takes it, or why not. */
function readOne(
  field: Field,
  word: ConditionWord,
  typed: string,
): { value: string } | { problem: string } {
  if (field.type === 'link') return readLinkText(word, typed);
  if (field.type !== 'text' && field.type !== 'number') return { problem: 'Needs a value.' };
  const read = readValue(field, typed);
  if ('problem' in read) return read;
  return read.value === null ? { problem: 'Needs a value.' } : { value: read.value };
}

/**
 * The condition `choice` on `field` makes with `typed` (none, one value, the two ends of a range,
 * or the picks: option ids, or user ids and `me`), each read as the field's type reads it; or the problem,
 * such as a missing value or ends the wrong way round.
 */
export function conditionFrom(
  field: Field,
  choice: ConditionChoice,
  typed: readonly string[] = [],
): ConditionOutcome {
  const made = (value: string | undefined): ConditionOutcome => ({
    kind: 'condition',
    condition: { fieldId: field.id, condition: choice.word, value },
  });
  if (choice.takes === 'nothing') return made(choice.value);
  if (choice.takes === 'day' || choice.takes === 'days') {
    const days = typed.slice(0, choice.takes === 'day' ? 1 : 2);
    if (days.length < (choice.takes === 'day' ? 1 : 2) || !days.every((day) => dayOf(day))) {
      return { problem: choice.takes === 'day' ? 'Pick a day.' : 'Pick both days.' };
    }
    const [from = '', to = ''] = days;
    // Days as `YYYY-MM-DD` sort as text in day order.
    if (choice.takes === 'days' && from > to) return { problem: 'Put the earlier day first.' };
    return made(days.join(','));
  }
  if (choice.takes === 'users' || choice.takes === 'options') {
    const picked = [...new Set(typed)];
    if (picked.length > 0) return made(picked.join(','));
    return { problem: choice.takes === 'users' ? 'Pick a teammate.' : 'Pick an option.' };
  }
  const read = (choice.takes === 'one' ? typed.slice(0, 1) : typed.slice(0, 2)).map((text) =>
    readOne(field, choice.word, text),
  );
  const values: string[] = [];
  for (const one of read) {
    if ('problem' in one) return one;
    values.push(one.value);
  }
  const [from, to] = values;
  if (choice.takes === 'range') {
    if (from === undefined || to === undefined) return { problem: 'Needs a value.' };
    if (Number(from) > Number(to)) return { problem: 'Put the smaller number first.' };
  }
  return from === undefined ? { problem: 'Needs a value.' } : made(values.join(','));
}

/**
 * The choice `field` offers for `condition`'s word (and, for a choice carrying its value, its value),
 * if its type offers it.
 */
export const choiceOf = (
  field: Field,
  { condition, value }: Pick<FieldCondition, 'condition' | 'value'>,
): ConditionChoice | undefined =>
  conditionChoices(field).find(
    (choice) => choice.word === condition && (choice.value === undefined || choice.value === value),
  );

/**
 * The values `condition` holds, one per box its choice shows (one value, or a range's two ends),
 * or the options or users it picks.
 */
export function typedValues(condition: FieldCondition): string[] {
  const { value } = condition;
  if (value === undefined) return [];
  return takesList(condition.condition) ? value.split(',') : [value];
}

/**
 * What changing just the condition of `condition` (on `field`) to `choice` makes: the changed
 * condition, keeping the value when it still fits (the same kind of value) and dropping it for a
 * choice that takes none; or, when the value no longer fits, the boxes to ask with, holding what
 * carries over (a value becomes the first end of a range, which asks for the second end).
 */
export function changedCondition(
  field: Field,
  condition: FieldCondition,
  choice: ConditionChoice,
): { kind: 'condition'; condition: FieldCondition } | { kind: 'ask'; typed: string[] } {
  if (choice.takes === 'nothing') {
    return {
      kind: 'condition',
      condition: { ...condition, condition: choice.word, value: choice.value },
    };
  }
  if (choiceOf(field, condition)?.takes === choice.takes) {
    return { kind: 'condition', condition: { ...condition, condition: choice.word } };
  }
  if (choice.takes === 'users' || choice.takes === 'options') return { kind: 'ask', typed: [] };
  const [first = ''] = typedValues(condition);
  const one = choice.takes === 'one' || choice.takes === 'day';
  return { kind: 'ask', typed: one ? [first] : [first, ''] };
}

/**
 * Whether `condition` fits `field`'s type, as the api would take it: a condition the type offers
 * (`empty` and `filled` on every type), with values of the right kind, such as a real day or a
 * number. Picks are not checked here: the api names those it doesn't know.
 */
export function conditionFits(field: Field, condition: FieldCondition): boolean {
  if (condition.condition === 'empty' || condition.condition === 'filled') return true;
  const choice = choiceOf(field, condition);
  if (!choice) return false;
  if (!takesValue(choice)) return true;
  return 'condition' in conditionFrom(field, choice, typedValues(condition));
}
