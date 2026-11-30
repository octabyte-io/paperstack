// Where search words match in a name shown, by the api's rules (its `SearchWords` split in
// apps/api/src/search/search-words.ts and the `search_fold` SQL function names are folded with):
// upper and lower case and accents ignored, a word matching anywhere inside a longer word,
// punctuation counting as a space. The one place the web reads search words.

/** Anything but a letter or a number counts as a space. */
const between = /[^\p{L}\p{N}]/u;

/** One character as search compares it: lowercased, without accents, punctuation as a space. */
function fold(character: string): string {
  const plain = character.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return between.test(plain) ? ' ' : plain;
}

/** A piece of a name: `matched` when one of the search words matched it. */
export interface MarkedPart {
  text: string;
  matched: boolean;
}

/**
 * The words of the search words `typed` (exactly as typed) as search compares them; none when only
 * spaces or punctuation were typed, which the api refuses.
 */
export function wordsOf(typed: string): string[] {
  return Array.from(typed, fold)
    .join('')
    .split(' ')
    .filter((word) => word !== '');
}

/**
 * `text` cut into its pieces, in order, each saying whether a word of the search words `typed`
 * matched it; the pieces joined give `text` back.
 */
export function markMatches(text: string, typed: string): MarkedPart[] {
  // Each folded character, with where its character starts and ends in `text`.
  let folded = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const character of text) {
    const end = at + character.length;
    const plain = fold(character);
    // A lone accent folds to nothing: it goes with the character before it.
    for (let last = ends.length - 1; plain === '' && ends[last] === at; last -= 1) ends[last] = end;
    for (const unit of plain) {
      folded += unit;
      starts.push(at);
      ends.push(end);
    }
    at = end;
  }
  const marked = Array.from({ length: text.length }, () => false);
  for (const word of wordsOf(typed)) {
    for (let found = folded.indexOf(word); found !== -1; found = folded.indexOf(word, found + 1)) {
      const from = starts[found] ?? 0;
      const to = ends[found + word.length - 1] ?? from;
      marked.fill(true, from, to);
    }
  }
  const parts: MarkedPart[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const matched = marked[index] ?? false;
    const last = parts.at(-1);
    if (last?.matched === matched) last.text += text.charAt(index);
    else parts.push({ text: text.charAt(index), matched });
  }
  return parts;
}
