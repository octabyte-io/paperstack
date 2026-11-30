// How a document's value in one field is read, by the field's type: what to save (`null` to clear)
// or the messages refusing it. The api saves values by these rules, and the plugin SDK's test
// environment copies them from here.
import { linkMessage, linkRule } from '@paperstack/link-rule';
import { numberValueMax, textValueMaxLength } from '@paperstack/limits';
import type { FieldType } from '@paperstack/search-words';
import { z } from 'zod';

import { atMost, oneLine, spacesTrimmed } from './text-length.js';

/** Nothing left means no value (`null`). */
const noneIfEmpty = (value: string) => (value === '' ? null : value);

/** Spaces trimmed at both ends; nothing left means no value (`null`). */
const trimmedOrNone = z.string().trim().transform(noneIfEmpty);

/** Most digits before the decimal point, as in the largest number value. */
const numberWholeDigitsMax = numberValueMax.indexOf('.');

/** The largest number value with commas between thousands, for messages. */
const numberValueMaxShown = numberValueMax.replace(/\B(?=(?:\d{3})+\.)/gu, ',');

/**
 * A number as plain decimal text: an optional leading minus, digits, and optionally a dot with 1
 * to 4 digits, never rounded and within the column's range. Leading zeros are dropped and negative
 * zero becomes zero; trailing decimal zeros are kept as sent, so `1234.50` stays `1234.50`.
 */
const plainNumber = z.string().transform((text, context) => {
  const refuse = (message: string) => {
    context.addIssue({ code: 'custom', message });
    return z.NEVER;
  };
  const parts = /^(-?)(\d+)(?:\.(\d+))?$/u.exec(text);
  if (!parts) return refuse('Must be a number.');
  const [, minus = '', digits = '', decimals] = parts;
  if (decimals !== undefined && decimals.length > 4) {
    return refuse('Use at most 4 decimal places.');
  }
  const whole = digits.replace(/^0+(?=\d)/u, '');
  if (whole.length > numberWholeDigitsMax) {
    return refuse(`Must be between -${numberValueMaxShown} and ${numberValueMaxShown}.`);
  }
  const zero = /^[0.]*$/u.test(`${whole}${decimals ?? ''}`);
  return `${zero ? '' : minus}${whole}${decimals === undefined ? '' : `.${decimals}`}`;
});

/**
 * The types whose value is one piece of text per document; a user field's is a list of users, a
 * select or multi-select field's value is chosen from its options, and a yes/no field's is `true`
 * or `false`.
 */
export type TextValueType = Exclude<FieldType, 'user' | 'select' | 'multi_select' | 'yes_no'>;

/**
 * A yes/no answer: only JSON `true` or `false`. Anything else, `null` and `""` included, is refused
 * rather than taken as "not set": clearing is only `DELETE`.
 */
export const yesNoRule = z.boolean({ error: 'Choose yes or no.' });

/**
 * A select field's value: the id of the one option chosen, as text. Whether it is one of the
 * field's options is checked against the database afterwards.
 */
export const chosenOptionRule = z.string();

const dateMessage = 'Enter a date like 2026-03-12.';
const yearMessage = 'Enter a year from 1000 to 9999.';

/** Whether a year in the years values may have, 1000 to 9999. */
const inYearRange = (year: number) => year >= 1000 && year <= 9999;

/** Whether the year, month (1 to 12) and day name a real day: 29 February only in a leap year. */
function isRealDay(year: number, month: number, day: number): boolean {
  // `Date.UTC` rolls an impossible day over into the next month; a real day comes back as given.
  const at = new Date(Date.UTC(year, month - 1, day));
  return month >= 1 && month <= 12 && at.getUTCMonth() === month - 1 && at.getUTCDate() === day;
}

/**
 * A rule for a value sent as text: `read` answers what to save or a refusal's message. Text empty
 * once trimmed clears the value; anything but text gets `wrongKind`.
 */
const textRule = (wrongKind: string, read: (text: string) => { save: string } | string) =>
  z.unknown().transform((sent, context) => {
    const refuse = (message: string) => {
      context.addIssue({ code: 'custom', message });
      return z.NEVER;
    };
    if (typeof sent !== 'string') return refuse(wrongKind);
    const text = sent.trim();
    if (text === '') return null;
    const answer = read(text);
    return typeof answer === 'string' ? refuse(answer) : answer.save;
  });

/**
 * A plain calendar day as exactly `YYYY-MM-DD`, a real day in the years 1000 to 9999. Anything
 * else, a value that is not text included, gets one message.
 */
const plainDay = textRule(dateMessage, (text) => {
  const parts = /^(\d{4,})-(\d{2})-(\d{2})$/u.exec(text);
  if (!parts) return dateMessage;
  const [year, month, day] = parts.slice(1).map(Number) as [number, number, number];
  if (!inYearRange(year)) return yearMessage;
  return isRealDay(year, month, day) ? { save: text } : dateMessage;
});

const momentMessage = 'Enter a date and time like 2026-03-12T09:30Z.';

/** One minute, in milliseconds. */
const minute = 60_000;

/**
 * A moment as a full ISO date and time with its zone, `Z` or an offset such as `+01:00`
 * (`2026-03-12T10:30+01:00`), turned into UTC: always answered as `2026-03-12T09:30:00.000Z`.
 * Seconds or milliseconds other than zero are refused, never rounded; the year, in UTC, is 1000 to
 * 9999. Anything else, a value that is not text included, gets one message.
 */
const utcMoment = textRule(momentMessage, (text) => {
  const match =
    /^(?<year>\d{4,})-(?<month>\d{2})-(?<day>\d{2})T(?<hours>\d{2}):(?<minutes>\d{2})(?::(?<seconds>\d{2})(?:\.(?<fraction>\d+))?)?(?:Z|(?<sign>[+-])(?<offsetHours>\d{2}):?(?<offsetMinutes>\d{2})?)$/u.exec(
      text,
    );
  if (!match?.groups) return momentMessage;
  const part = (name: string) => Number(match.groups?.[name] ?? '0');
  const [year, month, day] = [part('year'), part('month'), part('day')];
  const [hours, minutes, seconds] = [part('hours'), part('minutes'), part('seconds')];
  const [offsetHours, offsetMinutes] = [part('offsetHours'), part('offsetMinutes')];
  if (
    !isRealDay(year, month, day) ||
    hours > 23 ||
    minutes > 59 ||
    seconds > 59 ||
    offsetHours > 23 ||
    offsetMinutes > 59
  ) {
    return momentMessage;
  }
  if (seconds !== 0 || part('fraction') !== 0) {
    return 'Times are saved to the minute; leave out seconds.';
  }
  const offset = (offsetHours * 60 + offsetMinutes) * (match.groups.sign === '-' ? -1 : 1);
  const at = new Date(Date.UTC(year, month - 1, day, hours, minutes) - offset * minute);
  if (!inYearRange(at.getUTCFullYear())) return yearMessage;
  return { save: at.toISOString() };
});

/**
 * Each type's rules for a value as sent: what to save, or `null` to clear. A refusal's message is
 * shown on `value`, a value of the wrong kind getting the type's own.
 */
export const valueRules: Record<TextValueType, z.ZodType<string | null>> = {
  /**
   * One line of up to 255 characters; inner spaces kept as typed. Only spaces are trimmed: a line
   * break at either end is refused, never quietly dropped.
   */
  text: spacesTrimmed
    .transform(noneIfEmpty)
    .pipe(oneLine.pipe(atMost(textValueMaxLength)).nullable()),
  /** Exact plain decimal text within the column's range; see {@link plainNumber}. */
  number: trimmedOrNone.pipe(plainNumber.nullable()),
  /** A real day as exactly `YYYY-MM-DD`; see {@link plainDay}. */
  date: plainDay,
  /** A moment to the minute, answered in UTC; see {@link utcMoment}. */
  date_time: utcMoment,
  /**
   * The full `http` or `https` address by the shared link rule (`acme.com` saves
   * `https://acme.com`); a value that is not text gets the rule's message.
   */
  link: z.string({ error: linkMessage }).trim().transform(noneIfEmpty).pipe(linkRule.nullable()),
};
