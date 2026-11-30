// The documents list's field filter (see the ADR on a field filter being one repeated parameter per
// condition): `?field=<fieldId>:<condition>:<value>`. This file reads what was sent (the grammar and
// each value by its field's type) into plain data, and collects the users and options named for
// whoever reads it to check they exist. Each type's own conditions are in `typeReaders` below;
// `any` and `all` on user, select and multi-select fields are read by `userMatch` and
// `optionMatch`.
import { linkMaxLength, linkRule } from '@paperstack/link-rule';
import type { FieldType } from '@paperstack/search-words';
import { z } from 'zod';

import { nextDay } from './days.js';
import { type TextValueType, valueRules } from './value-rules.js';
import type { PlainCondition, ValueMatch } from './value-match.js';

/** True when fields of `type` list options to choose from. */
const hasOptions = (type: FieldType): type is 'select' | 'multi_select' =>
  type === 'select' || type === 'multi_select';

/** Every condition word of the filter's grammar, whichever field types offer them so far. */
const conditionWords = [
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

type ConditionWord = (typeof conditionWords)[number];

/** One condition as sent: a field id (in lower case, not yet checked), a condition word and its value. */
export interface FieldCondition {
  fieldId: string;
  condition: ConditionWord;
  /** Everything after the second colon, colons and commas included; left out when there is none. */
  value: string | undefined;
}

const isConditionWord = (word: string): word is ConditionWord =>
  (conditionWords as readonly string[]).includes(word);

/** One `field` parameter read into its parts, or `undefined` when it breaks the grammar. */
function readCondition(text: string): FieldCondition | undefined {
  const [fieldId = '', condition = '', ...rest] = text.split(':');
  if (!isConditionWord(condition)) return undefined;
  return {
    fieldId: fieldId.toLowerCase(),
    condition,
    value: rest.length === 0 ? undefined : rest.join(':'),
  };
}

/** The most field conditions one documents list may filter by. */
export const filterConditionsMax = 5;

/**
 * The field conditions a list filters by, repeated as `?field=<condition>&field=<condition>`: one
 * or many. The field's type decides which conditions and values it takes, checked once the fields
 * are loaded.
 */
export const FilterConditions = z
  .preprocess(
    (value) => (typeof value === 'string' ? [value] : value),
    z.array(z.string()).transform((texts, context) =>
      texts.flatMap((text) => {
        const condition = readCondition(text);
        if (condition) return [condition];
        context.addIssue({
          code: 'custom',
          message: `"${text}": write each condition as <fieldId>:<condition>:<value>, the condition one of ${conditionWords.join(', ')}.`,
        });
        return [];
      }),
    ),
  )
  .meta({
    description: [
      'One condition per parameter, repeated (at most 5, and at most 10 tags and conditions together): `<fieldId>:<condition>:<value>`.',
      `Conditions: ${conditionWords.map((word) => `\`${word}\``).join(', ')}.`,
      'Text: `is` (the whole value) and `contains`, case ignored but accents kept; everything after the second colon is the value.',
      'Number: `is`, `lt`, `gt` (leaving the value out) and `between:<from>,<to>` (keeping both ends).',
      'Select: `any:<optionId>,<optionId>` (holding any of these options). Multi-select: `any` (holding any of them) and `all` (holding every one). An option is named by its id.',
      'User: `any:<userId>,<userId>` (holding any of these users), and on a field allowing more than one user `all` (holding every one); a user is named by id or as `me`, whoever asks, and deactivated users count.',
      'Link: `is` (the whole address, read as it is saved: `acme.com` is `https://acme.com`) and `contains` (as typed), case ignored.',
      "Date and date and time: `on`, `before` and `after` (leaving the day out) and `between:<from>,<to>` (keeping both ends), each taking plain days such as `2026-10-31`; a date and time's day runs from midnight to midnight in `tz`.",
      'Yes/no: `is:yes` and `is:no` (a "No" only, never not set); `empty` is not set and `filled` is yes or no.',
      '`empty` (no value) and `filled` (a value) take no value. Every condition must hold.',
    ].join(' '),
  });

/** Why a condition's value is refused. */
interface Refusal {
  refusal: string;
}

/** What a condition's value turned into: what a value must match, or why it is refused. */
type Matched = ValueMatch | Refusal;

/** A value read from what was sent, or why it is refused. */
export type Read = { value: string } | Refusal;

/** Each condition a type offers beyond `empty`, `filled`, `any` and `all`, reading its value sent. */
type TypeReaders = Partial<Record<ConditionWord, (value: string) => Matched>>;

/**
 * A value read by its type's own value rules (trimmed, its maximum, its form), or why it is
 * refused; an empty value is refused as missing.
 */
export function readValue(type: TextValueType, text: string): Read {
  const parsed = valueRules[type].safeParse(text);
  if (!parsed.success) return { refusal: parsed.error.issues[0]?.message ?? 'Is not valid.' };
  return parsed.data === null ? { refusal: 'Needs a value.' } : { value: parsed.data };
}

/** A condition read by `read`, then matched by `match` once read. */
const withRead =
  (read: (sent: string) => Read, match: (value: string) => ValueMatch) =>
  (sent: string): Matched => {
    const got = read(sent);
    return 'refusal' in got ? got : match(got.value);
  };

/**
 * Text matched as a text field's is: `is` the whole value and `contains` anywhere. `read` reads
 * each condition's value sent.
 */
const textReaders = (
  type: 'text' | 'link',
  read: Record<'is' | 'contains', (value: string) => Read>,
): TypeReaders => ({
  is: withRead(read.is, (value) => ({ type, kind: 'is', value })),
  contains: withRead(read.contains, (value) => ({ type, kind: 'contains', value })),
});

/**
 * Link text to look for: trimmed, up to a link's length, taken as typed (never turned into a full
 * address, so `acme` finds `https://acme.com`).
 */
export function readLinkText(sent: string): Read {
  const value = sent.trim();
  if (value === '') return { refusal: 'Needs a value.' };
  if (Array.from(value).length > linkMaxLength) {
    return { refusal: `Must be at most ${linkMaxLength.toLocaleString('en-US')} characters.` };
  }
  return { value };
}

/**
 * A whole link to look for: turned into the full address the shared link rule saves when it takes
 * it (`acme.com` is `https://acme.com`, as saved), else taken as typed (so it matches nothing saved).
 */
export function readWholeLink(sent: string): Read {
  const full = linkRule.safeParse(sent);
  return full.success ? { value: full.data } : readLinkText(sent);
}

/** A `between` value's two ends, each read by `read`, or why it is refused. */
function readEnds(
  value: string,
  read: (end: string) => Read,
  what: string,
): [string, string] | Refusal {
  const ends = value.split(',');
  if (ends.length !== 2) return { refusal: `Give two ${what} separated by a comma.` };
  const [from, to] = ends.map(read);
  if (!from || 'refusal' in from) return from ?? { refusal: 'Needs a value.' };
  if (!to || 'refusal' in to) return to ?? { refusal: 'Needs a value.' };
  return [from.value, to.value];
}

/** A plain day as `YYYY-MM-DD` by a date field's own rule, or why it is refused. */
const readDay = (sent: string) => readValue('date', sent);

/**
 * The days conditions of a plain date or a date and time: `on`, `before` and `after` a day, and
 * `between` two days keeping both, each read into the days from the start of one day up to (not
 * including) the start of another.
 */
function dayReaders(type: 'date' | 'date_time'): TypeReaders {
  const days = (from: string | undefined, to: string | undefined): ValueMatch => ({
    type,
    kind: 'days',
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  });
  return {
    on: withRead(readDay, (value) => days(value, nextDay(value))),
    before: withRead(readDay, (value) => days(undefined, value)),
    after: withRead(readDay, (value) => days(nextDay(value), undefined)),
    between: (value) => {
      const ends = readEnds(value, readDay, 'days');
      if ('refusal' in ends) return ends;
      const [from, to] = ends;
      // Plain days as `YYYY-MM-DD` (four-digit years) sort as text in day order.
      if (from > to) return { refusal: 'Put the earlier day first.' };
      return days(from, nextDay(to));
    },
  };
}

/** A number compared by `op` with the number sent. */
const compareNumber = (op: '=' | '<' | '>') =>
  withRead(
    (sent) => readValue('number', sent),
    (value) => ({ type: 'number', kind: 'compare', op, value }),
  );

/**
 * Each type's conditions; `any` and `all` on user, select and multi-select fields are read by
 * `pickedCondition`, which knows the caller.
 */
const typeReaders: Record<FieldType, TypeReaders> = {
  text: textReaders('text', {
    is: (sent) => readValue('text', sent),
    contains: (sent) => readValue('text', sent),
  }),
  number: {
    is: compareNumber('='),
    lt: compareNumber('<'),
    gt: compareNumber('>'),
    between: (value) => {
      const ends = readEnds(value, (end) => readValue('number', end), 'numbers');
      if ('refusal' in ends) return ends;
      const [from, to] = ends;
      if (Number(from) > Number(to)) return { refusal: 'Put the smaller number first.' };
      return { type: 'number', kind: 'between', from, to };
    },
  },
  user: {},
  /** A plain day, the same everywhere; a date and time's day is judged in the viewer's zone. */
  date: dayReaders('date'),
  date_time: dayReaders('date_time'),
  link: textReaders('link', { is: readWholeLink, contains: readLinkText }),
  /** "No" is an answer: `is:no` and `filled` find it, `empty` only finds no answer at all. */
  yes_no: {
    is: (sent) => {
      const answer = sent.trim().toLowerCase();
      if (answer !== 'yes' && answer !== 'no') return { refusal: 'Choose yes or no.' };
      return { type: 'yes_no', kind: 'yes_no', value: answer === 'yes' };
    },
  },
  select: {},
  multi_select: {},
};

/** Each type as messages name it. */
const typeWords: Record<FieldType, string> = {
  text: 'text',
  number: 'number',
  user: 'user',
  date: 'date',
  date_time: 'date and time',
  link: 'link',
  yes_no: 'yes/no',
  select: 'select',
  multi_select: 'multi-select',
};

/** A field as the filter reads it. */
export interface FilterField {
  id: string;
  name: string;
  type: FieldType;
  /** For a user field, whether it may hold more than one user. */
  allowMultiple: boolean;
}

/** Who is filtering, and the users and options the filter names so far, checked once every condition is read. */
export interface Named {
  /** The caller's user id, which `me` reads as. */
  me: string;
  /** Every user id named besides `me`, in the order sent. */
  users: string[];
  /** Every option id named, with the field it was named on, in the order sent. */
  options: { fieldId: string; optionId: string }[];
}

/**
 * The ids a condition's value lists, separated by commas, in lower case; or why it is refused.
 */
function readIds(value: string): string[] | string {
  const ids = value.split(',').map((id) => id.trim().toLowerCase());
  if (ids.every((id) => id === '')) return 'Needs a value.';
  if (ids.includes('')) return 'Leave no empty place between commas.';
  return ids;
}

/** Why `ids` are refused when one is listed twice (`what` naming one of them), or `undefined`. */
const twice = (ids: readonly string[], what: string) =>
  new Set(ids).size < ids.length ? `The same ${what} is in the list twice.` : undefined;

/**
 * A user field's `any` or `all` condition, its value the users named (user ids or `me`) separated
 * by commas, each added to `named.users`; or why it is refused.
 */
function userMatch(
  field: FilterField,
  condition: 'any' | 'all',
  value: string,
  named: Named,
): ValueMatch | string {
  if (condition === 'all' && !field.allowMultiple) {
    return `A user field holding one user doesn't offer "all".`;
  }
  const picks = readIds(value);
  if (typeof picks === 'string') return picks;
  const ids = picks.map((pick) => (pick === 'me' ? named.me : pick));
  const refusal = twice(ids, 'user');
  if (refusal) return refusal;
  named.users.push(...ids.filter((id) => id !== named.me));
  return { type: 'user', kind: condition, ids };
}

/**
 * A select or multi-select field's `any` or `all` condition, its value the options named by id
 * separated by commas, each added to `named.options` to be checked as the field's own; or why it
 * is refused.
 */
function optionMatch(
  field: FilterField & { type: 'select' | 'multi_select' },
  condition: 'any' | 'all',
  value: string,
  named: Named,
): ValueMatch | string {
  if (condition === 'all' && field.type === 'select') return `A select field doesn't offer "all".`;
  const ids = readIds(value);
  if (typeof ids === 'string') return ids;
  const refusal = twice(ids, 'option');
  if (refusal) return refusal;
  named.options.push(...ids.map((optionId) => ({ fieldId: field.id, optionId })));
  return { type: field.type, kind: condition, ids };
}

/** What one condition on `field` asks of its values, or why it is refused. */
export function matchOn(
  field: FilterField,
  { condition, value }: FieldCondition,
  named: Named,
): PlainCondition | string {
  const { id: fieldId, type } = field;
  if (condition === 'empty' || condition === 'filled') {
    if (value !== undefined && value.trim() !== '') return `"${condition}" takes no value.`;
    return { fieldId, type, kind: 'filled', not: condition === 'empty' };
  }
  let matched: Matched | string | undefined;
  if (type === 'user' && (condition === 'any' || condition === 'all')) {
    matched = userMatch(field, condition, value ?? '', named);
  } else if (hasOptions(type) && (condition === 'any' || condition === 'all')) {
    matched = optionMatch({ ...field, type }, condition, value ?? '', named);
  } else {
    matched = typeReaders[type][condition]?.(value ?? '');
  }
  if (matched === undefined) return `A ${typeWords[type]} field doesn't offer "${condition}".`;
  if (typeof matched === 'string') return matched;
  return 'refusal' in matched ? matched.refusal : { fieldId, ...matched };
}
