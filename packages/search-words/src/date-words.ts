import { addWord, cutWord, cutWords, sameName } from './edit-words.js';
import type { Ticks } from './filter-words.js';
import { type KeyWord, readSearchWords, type SearchWord } from './search-words.js';

// The rules of a menu picking the uploaded date: one date word at a time, `on:`, `before:` or
// `after:` a day written in full.

/** A key a date menu writes: the uploaded date on, before or after a day. */
export type DateKey = 'on' | 'before' | 'after';

const dateKeys: readonly DateKey[] = ['on', 'before', 'after'];

/** A date word as a date menu writes it: `after:2026-09-14`. */
export interface DateWord {
  key: DateKey;
  /** The day, as `YYYY-MM-DD`. */
  day: string;
}

/** A calendar day by its numbers: `month` 1 to 12. */
export interface WordDay {
  year: number;
  month: number;
  day: number;
}

/**
 * The day `text` names when it is a real day written in full (`2026-09-14`, never 30 February),
 * in the years 1000 to 9999, as search words take it; otherwise none.
 */
export function readDay(text: string): WordDay | undefined {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
  if (!parts) return undefined;
  const [year, month, day] = parts.slice(1).map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  const real = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return year >= 1000 && real ? { year, month, day } : undefined;
}

/** Whether `word` is a date word: `on:`, `before:` or `after:` typed bare in any case. */
function isDateWord(word: SearchWord): word is KeyWord {
  return word.kind === 'key' && !word.keyQuoted && dateKeys.some((key) => sameName(word.key, key));
}

/**
 * The date word `word` is when it has exactly the shape a date menu writes: not `-`, a plain
 * colon, one closed value that is a day written in full. Otherwise none (a range, a month, ...).
 */
function drawnDate(word: KeyWord): DateWord | undefined {
  const [only, ...more] = word.values;
  const key = dateKeys.find((each) => sameName(word.key, each));
  if (key === undefined || only === undefined || more.length > 0) return undefined;
  const shaped =
    !word.negated &&
    word.op === ':' &&
    word.unclosed === undefined &&
    readDay(only.text) !== undefined;
  return shaped ? { key, day: only.text } : undefined;
}

/**
 * The tick of a date menu in the search words `text`: one date word at a time, so it ticks only
 * when the words hold exactly one date word and it has the shape the menu writes. A range, a
 * month, a `-` word or a second date word are never ticked.
 */
export function readDate(text: string): Ticks<DateWord | undefined> {
  const words = readSearchWords(text).filter(isDateWord);
  const [only] = words;
  const ticked = words.length === 1 && only ? drawnDate(only) : undefined;
  return { ticked, onlyInBox: words.length > 0 && !ticked, holdsAny: words.length > 0 };
}

/**
 * The search words `text` with a date menu's choice `date` (none for "any time"): the first date
 * word the menu can draw replaced where it sits, the others cut out, or a new word added at the end
 * after one space. Date words the menu can't draw stay as typed.
 */
export function setDate(text: string, date: DateWord | undefined): string {
  const drawn = readSearchWords(text).filter(
    (word) => isDateWord(word) && drawnDate(word) !== undefined,
  );
  const [first, ...others] = drawn;
  const cut = cutWords(text, (word) => others.some((other) => other.start === word.start));
  if (!date) return first ? cutWord(cut, first) : cut;
  const written = `${date.key}:${date.day}`;
  if (!first) return addWord(cut, written);
  const tail = cut.slice(first.end);
  return cut.slice(0, first.start) + written + (/^\S/u.test(tail) ? ` ${tail}` : tail);
}

/** The search words `text` with every date word cut out, `-` words and undrawable ones too. */
export function clearDates(text: string): string {
  return cutWords(text, isDateWord);
}
