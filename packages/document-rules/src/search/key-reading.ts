import { type BuiltInKey, builtInKeys, type KeyWord, valuesOf } from '@paperstack/search-words';
import type { FieldType } from '@paperstack/search-words';

import type { ValueGuess } from './guesses.js';
import type { SearchCondition } from './search-condition.js';
import {
  type SearchKey,
  type SearchValue,
  type SearchWordProblemKind,
} from './understood-words.js';

// What reading one key word gives, shared by the built-in keys' and the fields' readers: the key,
// value and condition it means, or the problem it has.

/** A field a key word names, as search reads it. */
export interface SearchField {
  id: string;
  name: string;
  type: FieldType;
}

/**
 * A word's problem: its kind, the whole words to choose from (`several_people`), an option's name
 * to show as an example (`wrong_value` on a select), and the real names a value not found is
 * guessed from.
 */
export interface WordProblem {
  problem: SearchWordProblemKind;
  choices?: string[];
  example?: string;
  guess?: ValueGuess;
}

/**
 * What one key word reads as: its key, value and condition, or its problem, with the key it was
 * read as (when found) and maybe the whole word meant.
 */
export type KeyReading =
  | { key: SearchKey; value: SearchValue; condition: SearchCondition }
  | (WordProblem & { key?: SearchKey; suggestion?: string });

/** A built-in key. */
export const builtIn = (name: BuiltInKey): SearchKey => ({ kind: 'builtin', name });

/** The key naming `field`. */
export const fieldKey = ({ id, name, type }: SearchField): SearchKey => ({
  kind: 'field',
  id,
  name,
  type,
});

/** The built-in key `word`'s key is (ignoring case), unless it is quoted or none. */
export const builtInKeyOf = (word: KeyWord): BuiltInKey | undefined =>
  word.keyQuoted ? undefined : builtInKeys.find((key) => key === word.key.toLowerCase());

/**
 * The names a key word of a key taking a comma list (any of) lists: plain or `:=` alike, names
 * being matched whole; another operator is `wrong_value`, no name `missing_value`.
 */
export function listedNames(word: KeyWord): string[] | WordProblem {
  if (word.op !== ':' && word.op !== '=') return { problem: 'wrong_value' };
  const names = valuesOf(word);
  return names.length === 0 ? { problem: 'missing_value' } : names;
}
