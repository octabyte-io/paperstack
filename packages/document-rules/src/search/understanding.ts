// Reads search words into what a search provider takes (see the ADR on search words being read by
// the api into plain conditions): looks up every name typed in the asker's organization and turns
// each key word into a plain condition with ids, or lists every word it can't understand.
import type { KeyWord } from '@paperstack/search-words';

import { builtInReaders } from './built-in-readers.js';
import { readFieldWord } from './field-words.js';
import { builtIn, builtInKeyOf, type KeyReading } from './key-reading.js';
import type { Asker } from './names.js';
import type { SearchCondition, SplitFreeWord } from './search-condition.js';
import { type TypedWords, wordsOf } from './search-words.js';
import type { SearchWordProblem, UnderstoodWord } from './understood-words.js';
import { tooManyWords } from './word-caps.js';
import { builtInKeyWins, problemOf } from './word-problems.js';

/** The search words as understood: the provider's words and conditions, and the `words` echo. */
export interface Understood {
  words: SplitFreeWord[];
  conditions: SearchCondition[];
  understood: UnderstoodWord[];
}

/**
 * What a key word (typed in `typed`) means: a built-in key's (ignoring case) unless quoted, else
 * the field's it names (ignoring case). A built-in key wins over a field of its name; when the
 * word isn't understood as the built-in key, its problem says so and guesses the quoted field.
 */
async function readKeyWord(typed: string, word: KeyWord, asker: Asker): Promise<KeyReading> {
  const known = builtInKeyOf(word);
  const field = (name: string) => asker.names.fieldNamed(name);
  if (known === undefined) {
    const named = await field(word.key);
    if (named === undefined) return { problem: 'unknown_key' };
    return readFieldWord(word, named, asker);
  }
  const reading = await builtInReaders[known](word, asker);
  if (!('problem' in reading)) return reading;
  const key = builtIn(known);
  const named = await field(word.key);
  return named === undefined ? { ...reading, key } : builtInKeyWins(typed, word, key, named);
}

/**
 * The search words `typed` (read into `parts`) as understood by `asker`, or every word that isn't
 * understood (an unknown key or tag, a key with no value, too many words), in the order typed.
 * Days are judged in the asker's IANA zone.
 */
export async function understandSearchWords(
  { typed, parts }: TypedWords,
  asker: Asker,
): Promise<Understood | { problems: SearchWordProblem[] }> {
  const problems: SearchWordProblem[] = [];
  const understood: Understood = { words: [], conditions: [], understood: [] };
  for (const part of parts) {
    const place = {
      text: typed.slice(part.start, part.end),
      start: part.start,
      end: part.end,
      negated: part.negated,
    };
    if (part.kind === 'word') {
      const words = wordsOf(part.text);
      if (words.length > 0) {
        understood.words.push({ words, quoted: part.quoted, negated: part.negated });
      }
      understood.understood.push({ kind: 'free', ...place, quoted: part.quoted });
      continue;
    }
    const reading = await readKeyWord(typed, part, asker);
    if ('problem' in reading) {
      problems.push(await problemOf(asker.names, typed, part, reading));
      continue;
    }
    const { key, value, condition } = reading;
    understood.conditions.push({ ...condition, not: condition.not !== part.negated });
    understood.understood.push({ kind: 'key', ...place, key, value });
  }
  problems.push(...tooManyWords(typed, parts));
  if (problems.length > 0) return { problems: problems.sort((a, b) => a.start - b.start) };
  return understood;
}
