import {
  fieldWordsMost,
  freeWordsMost,
  keyWordsMost,
  type SearchWord,
} from '@paperstack/search-words';
import { builtInKeyOf } from './key-reading.js';
import type { SearchWordProblem } from './understood-words.js';
import { problemOn } from './word-problems.js';

// How many words a search takes, each kind counted apart; the first word past a cap is a
// `too_many_words` problem.

/**
 * Most words of each kind a search takes: free words, key words (built-in or a field's, negated
 * ones too, a comma list counting once) and field words.
 */
const caps: {
  words: 'free' | 'key' | 'field';
  most: number;
  counts: (part: SearchWord) => boolean;
}[] = [
  { words: 'free', most: freeWordsMost, counts: (part) => part.kind === 'word' },
  { words: 'key', most: keyWordsMost, counts: (part) => part.kind === 'key' },
  {
    words: 'field',
    most: fieldWordsMost,
    counts: (part) => part.kind === 'key' && builtInKeyOf(part) === undefined,
  },
];

/** A `too_many_words` problem on the first word past each cap the parts of `typed` go over. */
export function tooManyWords(typed: string, parts: readonly SearchWord[]): SearchWordProblem[] {
  return caps.flatMap(({ words, most, counts }) => {
    const counted = parts.filter(counts);
    const first = counted[most];
    if (first === undefined) return [];
    const cap = { words, most, count: counted.length };
    return [{ ...problemOn(typed, first, 'too_many_words'), cap }];
  });
}
