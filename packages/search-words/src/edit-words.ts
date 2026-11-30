import { readSearchWords, type SearchWord } from './search-words.js';

// The edits every add/remove-word rule makes to search words: adding a word at the end and cutting
// words out, keeping the rest of the text exactly as typed.

/** Whether two names are the same, ignoring case. */
export const sameName = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

/**
 * `text` with its last word's open quote closed, so a word added after it stays a word of its
 * own. A last `\` keeps meaning itself: it is doubled before the quote.
 */
function closeQuote(text: string): string {
  const closed = `${text}"`;
  return readSearchWords(closed).at(-1)?.unclosed ? `${text}\\"` : closed;
}

/** `text` with `word` added at its end after one space. */
export function addWord(text: string, word: string): string {
  const head = readSearchWords(text).at(-1)?.unclosed ? closeQuote(text) : text.trimEnd();
  return head === '' ? word : `${head} ${word}`;
}

/**
 * `text` with `word` cut out and one space around it with it, unless that would join its
 * neighbours; every other character stays where it was.
 */
export function cutWord(text: string, { start, end }: SearchWord): string {
  const head = text.slice(0, start);
  const tail = text.slice(end);
  if (tail !== '' && !/^\s/u.test(tail)) return head + tail;
  const tidyHead = head.trimEnd();
  return tidyHead === '' ? head + tail.trimStart() : tidyHead + tail;
}

/** `text` with every word `cut` says to cut taken out. */
export function cutWords(text: string, cut: (word: SearchWord) => boolean): string {
  return readSearchWords(text)
    .filter(cut)
    .reverse()
    .reduce((left, word) => cutWord(left, word), text);
}
