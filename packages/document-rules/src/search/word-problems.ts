import { builtInKeys, type KeyWord, quoted, type SearchWord } from '@paperstack/search-words';
import { guessKey, guessValue } from './guesses.js';
import type { KeyReading, SearchField } from './key-reading.js';
import type { SearchNames } from './names.js';
import {
  type SearchKey,
  type SearchWordProblem,
  type SearchWordProblemKind,
} from './understood-words.js';

// The problems of search words not understood, as the `search_words_not_understood` answer lists
// them: where each word sits, its kind, and a guess at the word meant when a real name is close.

/** A key word's reading that is a problem. */
type ProblemReading = Extract<KeyReading, { problem: SearchWordProblemKind }>;

/** A problem of `kind` on `word` as typed in `typed`, with what more it says (`choices` and so on). */
export const problemOn = (
  typed: string,
  word: SearchWord,
  kind: SearchWordProblemKind,
  more: Pick<SearchWordProblem, 'choices' | 'suggestion' | 'key' | 'example'> = {},
): SearchWordProblem => ({
  word: typed.slice(word.start, word.end),
  start: word.start,
  end: word.end,
  kind,
  ...more,
});

/**
 * `builtin_key_wins` on `word` (typed in `typed`), whose built-in `key` didn't understand it beside
 * `field`, of the key's name: its suggestion is the word with its key written as the field's
 * quoted name, its leading `-` and the rest kept as typed (`type:contract` becomes
 * `"Type":contract`).
 */
export function builtInKeyWins(
  typed: string,
  word: KeyWord,
  key: SearchKey,
  field: SearchField,
): ProblemReading {
  const suggestion = `${word.negated ? '-' : ''}${quoted(field.name)}${typed.slice(word.keyEnd, word.end)}`;
  return { problem: 'builtin_key_wins', key, suggestion };
}

/**
 * The problem a key word (typed in `typed`) has, with a guess at the word meant when a real name
 * is close: the value not found, else (an unknown key) a built-in key or a field's name of the
 * organization.
 */
export async function problemOf(
  names: SearchNames,
  typed: string,
  word: KeyWord,
  reading: ProblemReading,
): Promise<SearchWordProblem> {
  const { problem, guess, suggestion, ...more } = reading;
  const guessed =
    suggestion ??
    (guess !== undefined
      ? guessValue(typed, word, guess)
      : problem === 'unknown_key'
        ? guessKey(typed, word, [
            ...(word.keyQuoted ? [] : builtInKeys),
            ...(await names.fieldNames()),
          ])
        : undefined);
  return problemOn(typed, word, problem, {
    ...more,
    ...(guessed === undefined ? {} : { suggestion: guessed }),
  });
}
