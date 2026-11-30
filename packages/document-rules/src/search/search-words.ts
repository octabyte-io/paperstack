import { readSearchWords, type SearchWord } from '@paperstack/search-words';
import { z } from 'zod';

// How the api reads the search words typed (`q`) into their parts, with the shared reader: free
// words and key words, in the order typed. What the key words mean is the search words service's.

/** Longest search words, in characters (code points). */
const maxCharacters = 300;

const noWords = 'Type something to search for.';

/** Anything but a letter, a number or a mark on one: punctuation counts as a space. */
const wordBreak = /[^\p{L}\p{N}\p{M}]+/u;

/** The words a free word's text holds, punctuation counting as a space. */
export const wordsOf = (text: string): string[] =>
  text.split(wordBreak).filter((word) => word !== '');

/** The search words as typed, and their parts as the shared reader reads them. */
export interface TypedWords {
  typed: string;
  parts: SearchWord[];
}

/** Whether `part` is a word at all: a key word, or a free word holding a letter or a number. */
const isWord = (part: SearchWord) => part.kind === 'key' || wordsOf(part.text).length > 0;

/**
 * The search words exactly as typed (`q`), read into their parts. None at all (missing, empty, only
 * spaces or punctuation) or more than 300 characters is refused.
 */
export const SearchWords = z
  .string({ error: (issue) => (issue.input === undefined ? noWords : undefined) })
  .transform((typed, context): TypedWords => {
    const parts = readSearchWords(typed);
    const message = !parts.some(isWord)
      ? noWords
      : Array.from(typed).length > maxCharacters
        ? `Use at most ${String(maxCharacters)} characters.`
        : undefined;
    if (message === undefined) return { typed, parts };
    context.addIssue({ code: 'custom', message });
    return z.NEVER;
  })
  .meta({
    description: `The search words, as typed: free words and key words (\`tag:paid\`), at least one word, at most ${String(maxCharacters)} characters.`,
  });
