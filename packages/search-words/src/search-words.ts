/**
 * The operator typed between a search key's colon and its value. `:` means none was typed
 * (`customer:acme`), which the api reads per key (contains on text, is on numbers); `=` is a
 * typed `:=` (`customer:=acme`, is exactly).
 */
export type SearchWordOperator = ':' | '=' | '>' | '>=' | '<' | '<=';

/** One free word as typed: `invoice`, `"annual report"`, `-draft`, `10:30`. */
export interface FreeWord {
  kind: 'word';
  /** The word without its quotes and leading `-`, with `\"` and `\\` read inside quotes. */
  text: string;
  quoted: boolean;
  negated: boolean;
  /** Where the whole word sits in the text, its `-` and quotes included; `end` is exclusive. */
  start: number;
  end: number;
  /** An opening quote with no closing quote: the word runs to the end of the text. */
  unclosed?: true;
}

/** One value of a key word's comma list: `me` or `"Sara Khan"` in `by:me,"Sara Khan"`. */
interface KeyWordValue {
  /** The value without its quotes, with `\"` and `\\` read inside them, trimmed. */
  text: string;
  quoted: boolean;
  /** Where the value sits in the text, its quotes included; `end` is exclusive. */
  start: number;
  end: number;
}

/** One key word as typed: `customer:acme`, `-tag:paid`, `amount:>=100`, `"Invoice Number":INV-1`. */
export interface KeyWord {
  kind: 'key';
  /** The search key without its quotes, as typed (its case kept). */
  key: string;
  keyQuoted: boolean;
  op: SearchWordOperator;
  /**
   * The value, comma lists and `a..b` ranges kept whole; `''` when none. One quoted value comes
   * without its quotes (`valueQuoted`); a comma list holding a quoted value is kept as typed.
   */
  value: string;
  valueQuoted: boolean;
  /**
   * The value read as a comma list (any of, on the keys that take one): each value apart, a quoted
   * one whole (`by:me,"Sara Khan"`), empty ones left out.
   */
  values: KeyWordValue[];
  negated: boolean;
  start: number;
  end: number;
  /** Where the key ends in the text: the index of its colon. */
  keyEnd: number;
  /** Where the value starts in the text, after the colon and the operator. */
  valueStart: number;
  unclosed?: true;
}

/** One part of the search words: a free word or a key word. */
export type SearchWord = FreeWord | KeyWord;

/**
 * A value that needs no quotes: no space, quote or comma, and not starting with what would be read
 * as an operator (`>`, `<`, `=`).
 */
const bareValue = /^[^\s",<>=][^\s",]*$/u;

/** Text in double quotes, its `"` and `\\` escaped. */
export const quoted = (text: string) => `"${text.replace(/["\\]/gu, '\\$&')}"`;

/** A value as written in search words: as it is when nothing in it needs quotes, else quoted. */
export const valueText = (value: string) => (bareValue.test(value) ? value : quoted(value));

/** The texts of a key word's values (see `values`), for a key that takes a comma list (any of). */
export function valuesOf(word: KeyWord): string[] {
  return word.values.map(({ text }) => text);
}

/** Longest first, so `>=` is never read as `>` followed by a value starting with `=`. */
const operators = ['>=', '<=', '>', '<', '='] as const;

const isSpace = (char: string | undefined) => char !== undefined && /\s/u.test(char);
const startsWithLetter = (text: string) => /^\p{L}/u.test(text);

/** Reads a double-quoted text starting at the quote at `from`, with `\"` and `\\` inside. */
function readQuoted(text: string, from: number): { value: string; end: number; closed: boolean } {
  let value = '';
  let at = from + 1;
  while (at < text.length) {
    const char = text.charAt(at);
    if (char === '"') return { value, end: at + 1, closed: true };
    const next = text.charAt(at + 1);
    if (char === '\\' && (next === '"' || next === '\\')) {
      value += next;
      at += 2;
    } else {
      value += char;
      at += 1;
    }
  }
  return { value, end: text.length, closed: false };
}

/** The index of the first character at or after `from` that is a space or one of `stops`. */
function bareEnd(text: string, from: number, stops: string): number {
  let at = from;
  while (at < text.length && !isSpace(text[at]) && !stops.includes(text.charAt(at))) at += 1;
  return at;
}

/** Reads an unquoted text that may be a search key: up to a space, a colon or a quote. */
function readKeyBare(text: string, from: number) {
  const end = bareEnd(text, from, ':"');
  return { value: text.slice(from, end), end, closed: true, quoted: false };
}

/** Reads one value of a comma list at `from`: quoted, or bare up to a space or a comma. */
function readListValue(text: string, from: number) {
  if (text[from] === '"') {
    const inQuotes = readQuoted(text, from);
    return { text: inQuotes.value, quoted: true, start: from, ...inQuotes };
  }
  const end = bareEnd(text, from, ',');
  return { text: text.slice(from, end), quoted: false, start: from, end, closed: true };
}

/**
 * Reads a key word's operator and value, starting just after its colon: values apart at commas,
 * each quoted or not. The value ends at a space, or at a closing quote no comma follows.
 */
function readValue(text: string, from: number) {
  const op: SearchWordOperator = operators.find((typed) => text.startsWith(typed, from)) ?? ':';
  const valueStart = op === ':' ? from : from + op.length;
  const first = readListValue(text, valueStart);
  const read = [first];
  let last = first;
  while (last.closed && text[last.end] === ',') {
    last = readListValue(text, last.end + 1);
    read.push(last);
  }
  const { end, closed } = last;
  const valueQuoted = read.length === 1 && first.quoted;
  const values = read
    .map((value) => ({
      text: value.text.trim(),
      quoted: value.quoted,
      start: value.start,
      end: value.end,
    }))
    .filter((value) => value.text !== '');
  return {
    op,
    value: valueQuoted ? first.text : text.slice(valueStart, end),
    valueQuoted,
    values,
    valueStart,
    end,
    closed,
  };
}

/** Reads the one word that starts at `start` (not a space). */
function readWord(text: string, start: number): SearchWord {
  const negated = text[start] === '-' && start + 1 < text.length && !isSpace(text[start + 1]);
  const from = negated ? start + 1 : start;
  const head =
    text[from] === '"' ? { ...readQuoted(text, from), quoted: true } : readKeyBare(text, from);
  const isKey =
    head.closed &&
    text[head.end] === ':' &&
    (head.quoted ? head.value !== '' : startsWithLetter(head.value)) &&
    !text.startsWith('//', head.end + 1);
  if (isKey) {
    const read = readValue(text, head.end + 1);
    return {
      kind: 'key',
      key: head.value,
      keyQuoted: head.quoted,
      op: read.op,
      value: read.value,
      valueQuoted: read.valueQuoted,
      values: read.values,
      negated,
      start,
      end: read.end,
      keyEnd: head.end,
      valueStart: read.valueStart,
      ...(read.closed ? {} : { unclosed: true as const }),
    };
  }
  if (head.quoted) {
    return {
      kind: 'word',
      text: head.value,
      quoted: true,
      negated,
      start,
      end: head.end,
      ...(head.closed ? {} : { unclosed: true as const }),
    };
  }
  const end = bareEnd(text, from, '');
  return { kind: 'word', text: text.slice(from, end), quoted: false, negated, start, end };
}

/**
 * Splits search words into free words and key words, in the order typed. It only reads their
 * shape: which keys exist and what their values mean is the api's to decide. It never throws:
 * an unclosed quote runs to the end of the text.
 */
export function readSearchWords(text: string): SearchWord[] {
  const words: SearchWord[] = [];
  let at = 0;
  while (at < text.length) {
    if (isSpace(text[at])) {
      at += 1;
    } else {
      const word = readWord(text, at);
      words.push(word);
      at = word.end;
    }
  }
  return words;
}

/**
 * The search words with the one word between `start` and `end` replaced by `replacement`,
 * every other character kept exactly (the one-click fix for a word the api didn't understand).
 */
export function replaceSearchWord(
  text: string,
  word: { start: number; end: number },
  replacement: string,
): string {
  return text.slice(0, word.start) + replacement + text.slice(word.end);
}
