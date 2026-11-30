import { type KeyWord, quoted, valueText } from '@paperstack/search-words';

// "Did you mean" guesses for a search word not understood: the closest real name (a key, or a
// tag, option, person or file type) at most 2 letters off, ignoring case, written back into the
// whole word with its leading `-` and the rest kept as typed.

/** Most letters a name may be off by and still be guessed. */
const mostLettersOff = 2;

/** What a value is guessed from: which item of its comma list wasn't found, and the real names. */
export interface ValueGuess {
  /** The value's place among the word's values (see `values`). */
  item: number;
  names: readonly string[];
}

/**
 * How many letters `a` and `b` are apart: letters added, left out, changed or two side by side
 * swapped (each one letter).
 */
function lettersApart(a: readonly string[], b: readonly string[]): number {
  const rows = a.map(() => b.map(() => 0));
  const at = (i: number, j: number): number => {
    if (i < 0) return j + 1;
    if (j < 0) return i + 1;
    return rows[i]?.[j] ?? 0;
  };
  a.forEach((letterA, i) => {
    b.forEach((letterB, j) => {
      const changed = letterA === b[j] ? 0 : 1;
      let apart = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + changed);
      if (i > 0 && j > 0 && letterA === b[j - 1] && a[i - 1] === letterB) {
        apart = Math.min(apart, at(i - 2, j - 2) + 1);
      }
      (rows[i] ?? [])[j] = apart;
    });
  });
  return at(a.length - 1, b.length - 1);
}

const letterSplitter = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** The letters of `text` in lowercase, each as a person sees it (an accent or emoji whole). */
const letters = (text: string) =>
  Array.from(letterSplitter.segment(text.toLowerCase()), ({ segment }) => segment);

/** The name of `names` closest to `typed` ignoring case, when it is at most 2 letters off. */
function closestName(typed: string, names: readonly string[]): string | undefined {
  const typedLetters = letters(typed.trim());
  let closest: { name: string; apart: number } | undefined;
  for (const name of names) {
    const apart = lettersApart(typedLetters, letters(name));
    if (apart <= mostLettersOff && (closest === undefined || apart < closest.apart)) {
      closest = { name, apart };
    }
  }
  return closest?.name;
}

/** A key that needs no quotes: starting with a letter, with no space, quote or colon. */
const bareKey = /^\p{L}[^\s":]*$/u;

/**
 * The whole word `word` (typed in `typed`) with its key swapped for the closest of `names` (in
 * lowercase unless it needs quotes), its `-` and the rest kept as typed; `undefined` when no name
 * is close. A quoted key stays quoted.
 */
export function guessKey(
  typed: string,
  word: KeyWord,
  names: readonly string[],
): string | undefined {
  const name = closestName(word.key, names);
  if (name === undefined) return undefined;
  const key = word.keyQuoted || !bareKey.test(name) ? quoted(name) : name.toLowerCase();
  const keyStart = word.start + (word.negated ? 1 : 0);
  return typed.slice(word.start, keyStart) + key + typed.slice(word.keyEnd, word.end);
}

/**
 * The whole word `word` (typed in `typed`) with its value `guess.item` (see `values`) swapped for
 * the closest of `guess.names` (in lowercase unless it needs quotes), every other character kept
 * as typed; `undefined` when no name is close.
 */
export function guessValue(
  typed: string,
  word: KeyWord,
  { item, names }: ValueGuess,
): string | undefined {
  const missing = word.values[item];
  const name = missing === undefined ? undefined : closestName(missing.text, names);
  if (missing === undefined || name === undefined) return undefined;
  const written = valueText(name);
  const value = written === name ? name.toLowerCase() : written;
  return typed.slice(word.start, missing.start) + value + typed.slice(missing.end, word.end);
}
