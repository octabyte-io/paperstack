// Search, as the real api searches: the documents in use the caller sees whose current file name,
// title or description hold every free word (even inside a longer word, ignoring case and accents,
// punctuation as a space) or whose current version's texts (its file text, and each plugin's text)
// have words starting with it, a quoted word's words inside one text, that meet every key word.
// Kept simple on purpose: the best match is ranked more roughly than the real api ranks it, and a
// result found by its texts carries no snippet.
import { createHash } from 'node:crypto';

import {
  SearchWords,
  type SplitFreeWord,
  understandSearchWords,
  wordsOf,
} from '@paperstack/document-rules';

import { type Answer, pageOf } from './answer.js';
import { timeZoneOf } from './days.js';
import { documentAnswer } from './document-answers.js';
import { Refusal, validationFailed } from './refusal.js';
import { searchNamesOf } from './search-names.js';
import { compare, documentsInUse } from './seen.js';
import { sightOf } from './sight.js';
import { meetsSearchCondition } from './value-matching.js';
import { currentOf, listCursor, type StoredDocument } from './world.js';

/** Text as search compares it: lowercased, without accents, punctuation and spaces as one space. */
const folded = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, ' ');

/** Words a document must hold next to each other, in order: one word, or a quoted word's words. */
type Run = readonly string[];

const runsOf = (word: SplitFreeWord): Run[] =>
  word.quoted ? [word.words] : word.words.map((one) => [one]);

/** Whether `names` (folded) hold `run` anywhere. */
const namesHold = (names: string, run: Run) => names.includes(folded(run.join(' ')).trim());

/** Whether `text`'s words have words starting with each of `run`'s, next to each other, in order. */
function textStartsWith(text: string, run: Run): boolean {
  const words = wordsOf(folded(text));
  const wanted = run.map((word) => folded(word).trim());
  return words.some((_, at) => wanted.every((word, index) => words[at + index]?.startsWith(word)));
}

const namesOf = (document: StoredDocument) =>
  folded(`${document.title} ${document.fileName} ${document.description}`);

/** The texts of `document`'s current version: its file text, once set, and each plugin's. */
function textsOf(document: StoredDocument): string[] {
  const { fileText, pluginTexts } = currentOf(document);
  return [
    ...(fileText?.state === 'read' ? [fileText.text] : []),
    ...[...pluginTexts.values()].map((kept) => kept.text),
  ];
}

/** Whether `document` matches `word`: its names hold, or one of its texts starts, each of its runs. */
function matches(document: StoredDocument, word: SplitFreeWord): boolean {
  const names = namesOf(document);
  const texts = textsOf(document);
  const found = runsOf(word).every(
    (run) => namesHold(names, run) || texts.some((text) => textStartsWith(text, run)),
  );
  return word.negated ? !found : found;
}

/** How well `document` matches `runs`, roughly: the title, then the file name, the description, its texts. */
function rankOf(document: StoredDocument, runs: readonly Run[]): number {
  const holds = (text: string) => runs.some((run) => namesHold(folded(text), run));
  if (holds(document.title)) return 4;
  if (holds(document.fileName)) return 3;
  if (holds(document.description)) return 2;
  return 1;
}

/** Where a page of results ends: the last one's rank, creation time and id, and the search's fingerprint. */
interface SearchPosition {
  rank: number;
  createdAt: string;
  id: string;
  wordsFingerprint: string;
}

const searchCursor = listCursor(
  (value): value is SearchPosition =>
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).join(',') === 'rank,createdAt,id,wordsFingerprint',
);

const searchDocuments: Answer = async ({ world, caller, query }) => {
  const words = SearchWords.safeParse(query.q);
  if (!words.success) {
    throw validationFailed(
      words.error.issues.map((issue) => ({ field: 'q', message: issue.message })),
    );
  }
  const { typed } = words.data;
  const zone = timeZoneOf(query);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([typed, zone]))
    .digest('base64url')
    .slice(0, 22);
  const read = await understandSearchWords(words.data, {
    names: searchNamesOf(world),
    userId: caller.kind === 'person' ? caller.user.id : null,
    timeZone: zone,
  });
  if ('problems' in read) {
    const count =
      read.problems.length === 1
        ? 'One search word needs'
        : `${String(read.problems.length)} search words need`;
    throw new Refusal('search_words_not_understood', `${count} fixing.`, {
      problems: read.problems,
    });
  }
  const sent = typeof query.cursor === 'string' ? searchCursor.read(query.cursor) : undefined;
  if (typeof query.cursor === 'string' && sent?.wordsFingerprint !== fingerprint) {
    throw validationFailed([{ field: 'cursor', message: 'Is not a cursor this search gave out.' }]);
  }
  const cursor = sent;
  const runs = read.words.filter((word) => !word.negated).flatMap(runsOf);
  const sight = sightOf(world, caller);
  const key = (document: StoredDocument): SearchPosition => ({
    rank: runs.length === 0 ? 0 : rankOf(document, runs),
    createdAt: document.createdAt.exact,
    id: document.id,
    wordsFingerprint: fingerprint,
  });
  /** Best first, then newest, then by id the same way. */
  const order = (a: SearchPosition, b: SearchPosition) =>
    b.rank - a.rank || compare(b.createdAt, a.createdAt) || compare(b.id, a.id);
  const rows = documentsInUse(world, sight)
    .filter((document) =>
      read.conditions.every((condition) => meetsSearchCondition(document, condition)),
    )
    .filter((document) => read.words.every((word) => matches(document, word)))
    .map((document) => ({ document, position: key(document) }))
    .filter((row) => !cursor || order(cursor, row.position) < 0)
    .toSorted((a, b) => order(a.position, b.position));
  const page = pageOf(
    rows,
    query.limit as number,
    (row) => documentAnswer(world, sight, row.document),
    (last) => searchCursor.encode(last.position),
  );
  return { status: 200, body: { ...page, words: read.understood } };
};

export const searchAnswers: Readonly<Record<string, Answer>> = { searchDocuments };
