// What search words are read into (see the ADR on search words being read by the api into plain
// conditions): free words split into their words, and plain conditions named by ids only, for a
// search provider to find documents by.
import type { ValueMatch } from '../value-match.js';

/**
 * One plain condition a document must meet, checked and named by ids only; `not` turns it around,
 * a document with no value counting as not matching. Tags: any of the tags `ids`, or any tag at
 * all (`filled`; with `not`, none). File types: the current version's stored type is any of
 * `mimeTypes` (`image/*` standing for every `image/` type). Uploaded by: any of the users `ids`.
 * Uploaded: added from the moment `from` (kept) up to `to` (left out), ISO times, `null` for an
 * open end. A field: what the value of the field `fieldId` must match, a date and time's days
 * judged in the IANA zone `timeZone` (UTC when left out).
 */
export type SearchCondition = { not: boolean } & (
  | { on: 'tags'; kind: 'any'; ids: string[] }
  | { on: 'tags'; kind: 'filled' }
  | { on: 'file_types'; mimeTypes: readonly string[] }
  | { on: 'uploaded_by'; ids: readonly string[] }
  | { on: 'uploaded'; from: string | null; to: string | null }
  | { on: 'field'; fieldId: string; match: ValueMatch; timeZone?: string }
);

/**
 * One free word as typed, split into its words by the api (punctuation counting as a space). Plain,
 * a document must hold each of its words; quoted, its words next to each other, in that order.
 * Negated, a document that would match it is left out.
 */
export interface SplitFreeWord {
  words: string[];
  quoted: boolean;
  negated: boolean;
}
