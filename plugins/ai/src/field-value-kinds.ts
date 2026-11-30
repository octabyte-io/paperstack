// How AI handles a value of each field type it suggests for, one record per type, so a new type
// is added in one place: the form the instructions ask for, whether its values are judged from the
// whole document, the value it keeps of an answer, how a value edited in the section is checked
// before it is written, when the document's value counts as the same, and what Automatic fill may
// write itself and when the document still holds what it wrote.
// Every check is PaperStack's own value rule for the type (the one the api saves values by), run
// on the value as is, never parsed or "fixed": a number with separators or 5 decimals, a date with
// no day, a link that is an email address or a phone number, a yes/no other than `true` or `false`
// doesn't fit (an answered link naming someone at its address, as the rule takes an email address,
// is dropped too). A kept value is in AI's text form (see `api-values.ts`), a date and time with
// no zone as a zone-less moment (see `date-time-fields.ts`), which is the same as the document's
// value when it is that moment in the zone of the person looking. A select or multi-select field
// keeps its options' ids (see `select-fields.ts` and `multi-select-fields.ts`), and Edit picks
// among its options, needing no check.
import { valueRules, yesNoRule } from '@octabyte-io/paperstack-plugin-sdk';

import { apiValueOf, textValueOf } from './api-values.js';
import { dateTimeForm, momentValueOf } from './date-time-fields.js';
import { isZoneless, sameValue } from './moments.js';
import { chosenOptionsOf, holdsAllOptions, multiSelectForm } from './multi-select-fields.js';
import { optionIdsOf } from './option-ids.js';
import { chosenOptionOf, selectForm, type SentOption } from './select-fields.js';

/** The types of field AI suggests values for so far. */
export type SuggestedType =
  'text' | 'number' | 'date' | 'date_time' | 'link' | 'yes_no' | 'select' | 'multi_select';

/** A value checked by its field's rule: the value in AI's text form, or the rule's message. */
export type CheckedValue = { readonly value: string } | { readonly problem: string };

/** How AI handles one type's values, as above. */
interface ValueKind {
  /** The exact form a value takes, as the instructions say it, for a field of `options`. */
  readonly form: (options: readonly SentOption[]) => string;
  /** Whether the instructions ask to judge the type's values from the whole document. */
  readonly judgedFromWholeDocument: boolean;
  /**
   * What AI keeps of the answer's `values` for a field of `options`; none when they don't fit.
   */
  readonly kept: (values: readonly string[], options: readonly SentOption[]) => string | undefined;
  /** `value` checked by the type's rule, as when a person edited it; none when Edit only picks. */
  readonly check: ((value: string) => CheckedValue) | undefined;
  /**
   * Whether `saved`, a value AI keeps, is the same as `now`, the document's value as the api
   * answers it, for a person looking from `timeZone`.
   */
  readonly same: (saved: string, now: unknown, timeZone: string | undefined) => boolean;
  /**
   * Whether Automatic fill may write kept value `value` itself: not a zone-less moment, which
   * becomes a moment only on a person's own clock.
   */
  readonly fillable: (value: string) => boolean;
  /** Whether `now`, the document's value, is still `written`, the value Automatic fill wrote. */
  readonly stillWritten: (written: string, now: unknown) => boolean;
}

/** Every kept value may be filled in. */
const always = () => true;

/** The document still holds the value written when `same` says so, in no one's time zone. */
const sameAs =
  (same: ValueKind['same']) =>
  (written: string, now: unknown): boolean =>
    same(written, now, undefined);

/** What an empty value is refused with: accepting one would clear the field. */
const emptyMessage = 'Enter a value.';

/** A rule's messages refusing a value, as one. */
const problemOf = ({ issues }: { readonly issues: readonly { readonly message: string }[] }) => ({
  problem: issues.map(({ message }) => message).join(' '),
});

/** A check by `rule`, empty refused, as for every type whose value is text. */
const checkedBy =
  (rule: (typeof valueRules)[keyof typeof valueRules]) =>
  (value: string): CheckedValue => {
    const read = rule.safeParse(value);
    if (!read.success) return problemOf(read.error);
    return read.data === null ? { problem: emptyMessage } : { value: read.data };
  };

/** A yes/no value checked by the yes/no rule: only the text `true` or `false` is one. */
function checkedYesNo(value: string): CheckedValue {
  const read = yesNoRule.safeParse(apiValueOf('yes_no', value));
  return read.success ? { value: String(read.data) } : problemOf(read.error);
}

/**
 * What AI keeps of an answered value: `ready` (as is when left out) and checked by `check`, then
 * kept only when it `fits` too.
 */
const keptBy =
  (
    check: (value: string) => CheckedValue,
    ready: (value: string) => string = (value) => value,
    fits: (value: string) => boolean = () => true,
  ) =>
  (value: string): string | undefined => {
    const checked = check(ready(value));
    return 'value' in checked && fits(checked.value) ? checked.value : undefined;
  };

/** What a type of one value keeps of an answer: its one value, kept by `kept`; none otherwise. */
const oneValue =
  (kept: (value: string) => string | undefined) =>
  (values: readonly string[]): string | undefined => {
    if (values.length !== 1) return undefined;
    const [value = ''] = values;
    return kept(value);
  };

const lineBreaks = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/gu;

/** Text with its inner line breaks folded into spaces and its ends trimmed. */
const folded = (value: string) => value.replace(lineBreaks, ' ').trim();

/**
 * Whether `link` names no one at its address: the link rule takes an email address such as
 * `billing@acme.com` as `https://billing@acme.com`, which is never what a link field means.
 */
const namesNoOne = (link: string) => URL.canParse(link) && new URL(link).username === '';

const equal = (saved: string, now: unknown) => saved === now;

/** A plain decimal's value as text with no trailing decimal zeros: `4250.00` and `4250` alike. */
const byValue = (number: string) => (number.includes('.') ? number.replace(/\.?0+$/u, '') : number);

/** Whether a number is the same by value: `4250.00` and `4250` alike. */
const sameNumber = (saved: string, now: unknown) =>
  typeof now === 'string' && byValue(saved) === byValue(now);

/** Whether a yes/no is the same: `true` or `false` as the boolean the api answers. */
const sameYesNo = (saved: string, now: unknown) =>
  typeof now === 'boolean' && saved === textValueOf(now);

const kinds: Readonly<Record<SuggestedType, ValueKind>> = {
  text: {
    form: () => 'text: one line, at most 255 characters',
    judgedFromWholeDocument: false,
    kept: oneValue(keptBy(checkedBy(valueRules.text), folded)),
    check: checkedBy(valueRules.text),
    same: equal,
    fillable: always,
    stillWritten: sameAs(equal),
  },
  number: {
    form: () =>
      'number: plain decimal with a dot, no thousands separators or currency signs, at most 4 decimals, such as 4250.00',
    judgedFromWholeDocument: true,
    kept: oneValue(keptBy(checkedBy(valueRules.number))),
    check: checkedBy(valueRules.number),
    same: sameNumber,
    fillable: always,
    stillWritten: sameAs(sameNumber),
  },
  date: {
    form: () => 'date: YYYY-MM-DD',
    judgedFromWholeDocument: true,
    kept: oneValue(keptBy(checkedBy(valueRules.date))),
    check: checkedBy(valueRules.date),
    same: equal,
    fillable: always,
    stillWritten: sameAs(equal),
  },
  date_time: {
    form: () => dateTimeForm,
    judgedFromWholeDocument: true,
    kept: oneValue(momentValueOf),
    check: checkedBy(valueRules.date_time),
    same: sameValue,
    fillable: (value) => !isZoneless(value),
    stillWritten: sameAs(sameValue),
  },
  link: {
    form: () => 'link: a web address',
    judgedFromWholeDocument: false,
    kept: oneValue(keptBy(checkedBy(valueRules.link), undefined, namesNoOne)),
    check: checkedBy(valueRules.link),
    same: equal,
    fillable: always,
    stillWritten: sameAs(equal),
  },
  yes_no: {
    form: () => 'yes/no: true or false, only when the text clearly says',
    judgedFromWholeDocument: false,
    kept: oneValue(keptBy(checkedYesNo)),
    check: checkedYesNo,
    same: sameYesNo,
    fillable: always,
    stillWritten: sameAs(sameYesNo),
  },
  select: {
    form: selectForm,
    judgedFromWholeDocument: false,
    kept: chosenOptionOf,
    check: undefined,
    same: equal,
    fillable: always,
    stillWritten: sameAs(equal),
  },
  multi_select: {
    form: multiSelectForm,
    judgedFromWholeDocument: false,
    kept: chosenOptionsOf,
    check: undefined,
    same: (saved, now) => holdsAllOptions(now, saved),
    fillable: always,
    // Exactly the options written: one picked since by hand is a change too.
    stillWritten: (written, now) =>
      holdsAllOptions(now, written) &&
      Array.isArray(now) &&
      now.length === optionIdsOf(written).length,
  },
};

/** Whether AI suggests values for fields of `type`. */
export const isSuggestedType = (type: string): type is SuggestedType => Object.hasOwn(kinds, type);

/** How AI handles values of `type`. */
export const valueKindOf = (type: SuggestedType): ValueKind => kinds[type];
