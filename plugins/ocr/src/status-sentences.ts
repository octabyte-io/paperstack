// The words the "OCR" section shows for an OCR status: the sentence for each fixed reason and note
// code the read job writes (the job never writes free text), language names (by the plain names
// `language-names.ts` gives), and when a read finished, in the person's language. New reasons are
// added to `status-codes.ts`, which then asks for their sentence here; notes are added here only.

import { languageName, type LanguageNames } from './language-names.js';
import type { FailedReason, NoteCode, NoteNumbers, SkippedReason } from './status-codes.js';

/** The sentence for each reason a read failed. */
const failedSentences: Readonly<Record<FailedReason, string>> = {
  file_unreadable: 'The file couldn’t be opened.',
  pdf_unopenable: 'Can’t open the PDF (broken or password-protected).',
  page_too_big: 'The page is too big to read (over 100 megapixels).',
  took_too_long: 'Reading took too long.',
  // Said with the missing languages' names when the row has them: see `failedSentence`.
  language_missing: 'A language needed isn’t installed on this server.',
  went_wrong: 'Something went wrong while reading.',
};

/** The sentence for each reason a file was skipped. */
const skippedSentences: Readonly<Record<SkippedReason, string>> = {
  has_text: 'Already has text.',
  too_big: 'The file is too big.',
  too_many_pages: 'The file has too many pages.',
  not_supported: 'OCR doesn’t read this kind of file.',
  auto_ocr_off: 'Auto OCR was off.',
  newer_version: 'A newer version was added.',
  document_gone: 'The document was moved to the trash or hidden from OCR while it was read.',
};

/** What a reason the section doesn't know reads as. */
const unknownReason = failedSentences.went_wrong;

/**
 * The sentence for a failed read's `reason`; an unknown one reads as "Something went wrong…". A
 * missing language names the ticked languages with no file, `missing`, by their plain `names`,
 * listed in `language`: "Polish isn’t installed on this server", "Polish and Greek aren’t…".
 */
export function failedSentence(
  reason: string | null,
  {
    missing = [],
    names = new Map(),
    language = 'en',
  }: {
    missing?: readonly string[];
    names?: LanguageNames;
    language?: string;
  } = {},
): string {
  if (reason === 'language_missing' && missing.length > 0) {
    const listed = new Intl.ListFormat(language, { type: 'conjunction' }).format(
      missing.map((code) => languageName(names, code)),
    );
    return `${listed} ${missing.length === 1 ? 'isn’t' : 'aren’t'} installed on this server.`;
  }
  return (failedSentences as Readonly<Record<string, string>>)[reason ?? ''] ?? unknownReason;
}

/** The sentence for a skip's `reason`; an unknown one reads as "Something went wrong…". */
export const skippedSentence = (reason: string | null) =>
  (skippedSentences as Readonly<Record<string, string>>)[reason ?? ''] ?? unknownReason;

/** A note a finished read left: its fixed code, and the numbers its sentence names. */
export interface Note {
  readonly code: string;
  readonly numbers: NoteNumbers;
}

/** A count of pages and what they were, such as "1 page too big" or "2 pages too big". */
const pagesWere = (count: number, written: string, what: string) =>
  `${written} ${count === 1 ? 'page' : 'pages'} ${what}`;

/** How a note's numbers are read: as counts, and as written in the person's language. */
interface NoteReader {
  readonly count: (name: keyof NoteNumbers) => number;
  readonly written: (name: keyof NoteNumbers) => string;
}

/**
 * The parts after a note's first that say why pages weren't read: those that already had text,
 * were too big, too slow or couldn't be read, each only when there were some.
 */
function whyNotRead({ count, written }: NoteReader): string {
  const parts = [
    count('withText') > 0 ? `${written('withText')} already had text` : '',
    count('tooBig') > 0 ? pagesWere(count('tooBig'), written('tooBig'), 'too big') : '',
    count('tooSlow') > 0 ? pagesWere(count('tooSlow'), written('tooSlow'), 'too slow to read') : '',
    count('failed') > 0 ? pagesWere(count('failed'), written('failed'), 'couldn’t be read') : '',
  ];
  return parts
    .filter((part) => part !== '')
    .map((part) => `; ${part}`)
    .join('');
}

/** The sentence for each note code, given its numbers. */
const noteSentences: Readonly<Record<NoteCode, (numbers: NoteReader) => string>> = {
  // A file with more pages than a read looks at: only its first ones were looked at, and read (all
  // of them, or how many when some weren't). A note kept with no `lookedAt` read them all.
  first_pages: (numbers) => {
    const { count, written } = numbers;
    const read =
      count('read') >= count('lookedAt')
        ? `the first ${written('read')}`
        : `${written('read')} of the first ${written('lookedAt')}`;
    return `Read ${read} of ${written('total')} pages (most is ${written('most')})${whyNotRead(numbers)}.`;
  },
  // A read that left some pages alone: they already had text, or couldn't be read.
  some_pages: (numbers) =>
    `Read ${numbers.written('read')} of ${numbers.written('total')} pages${whyNotRead(numbers)}.`,
};

/** The sentence for `note`, in `language`; nothing for a note the section doesn't know. */
export function noteSentence(note: Note, language: string): string | undefined {
  const format = new Intl.NumberFormat(language);
  const count = (name: keyof NoteNumbers) => note.numbers[name] ?? 0;
  const sentence = (noteSentences as Readonly<Record<string, (numbers: NoteReader) => string>>)[
    note.code
  ];
  return sentence?.({ count, written: (name) => format.format(count(name)) });
}

/** The plain names of the Tesseract languages `codes`, by `names`, such as "English, German". */
export const languagesLine = (codes: readonly string[], names: LanguageNames) =>
  codes.map((code) => languageName(names, code)).join(', ');

/** "12 pages", in `language`. */
export const pagesLine = (pages: number, language: string) =>
  `${new Intl.NumberFormat(language).format(pages)} pages`;

/** The units a time ago is told in, each with how many seconds it holds. */
const units = [
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
] as const;

/** How long ago `at` was, from `now`, in `language`, such as "2 min. ago" or "yesterday". */
export function timeAgo(at: Date, now: Date, language: string): string {
  const format = new Intl.RelativeTimeFormat(language, { style: 'short', numeric: 'auto' });
  const seconds = Math.max(0, Math.round((now.getTime() - at.getTime()) / 1000));
  for (const [unit, size] of units) {
    if (seconds >= size) return format.format(-Math.floor(seconds / size), unit);
  }
  return format.format(-seconds, 'second');
}

/** The exact date and time of `at`, in `language`, as shown on hover. */
export const exactTime = (at: Date, language: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(at);
