// What Word count's section says about a file text: its words counted with the browser's own word
// rules (`Intl.Segmenter`), which know languages that don't put spaces between words, and the
// number written in the person's language.
import type { SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';

/** A document's file text, as `api.documents.getText()` answers it. */
export type FileText = Awaited<ReturnType<SectionProps['api']['documents']['getText']>>;

/** Each language tag's words rules, or the browser's own for a tag it can't read. */
function wordPieces(language: string): Intl.Segmenter {
  try {
    return new Intl.Segmenter(language, { granularity: 'word' });
  } catch {
    return new Intl.Segmenter(undefined, { granularity: 'word' });
  }
}

/** How many words `text` holds: its word pieces, never its spaces or punctuation. */
function countWords(text: string, language: string): number {
  let count = 0;
  for (const piece of wordPieces(language).segment(text)) if (piece.isWordLike) count += 1;
  return count;
}

/** `count` written as the person's language writes numbers, such as `1,240` in English. */
function numberIn(count: number, language: string): string {
  try {
    return new Intl.NumberFormat(language).format(count);
  } catch {
    return new Intl.NumberFormat().format(count);
  }
}

/** The line the section shows for the file text `fileText`, to a person reading `language`. */
export function wordsLine(fileText: FileText, language: string): string {
  if (fileText.state === 'not_read_yet') {
    return 'This file hasn’t been read yet. Check back in a moment.';
  }
  if (fileText.state === 'failed') return 'Couldn’t read the words in this file';
  const count = countWords(fileText.text, language);
  if (count === 0) return 'No words found in this file (for example a scanned page)';
  const words = `${numberIn(count, language)} ${count === 1 ? 'word' : 'words'}`;
  return fileText.cut ? `At least ${words}` : words;
}
