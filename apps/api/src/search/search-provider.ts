import type { SearchCondition, SplitFreeWord } from '@paperstack/document-rules';

// The search provider interface (see the ADR on search going through a small provider interface):
// the one thing the api searches through, so another engine can be added later without touching
// the code that searches. PostgreSQL is the only provider for now.

/**
 * Injection token of the one {@link SearchProvider}: `@Inject(SEARCH) search: SearchProvider`.
 * Tests swap in a fake through it (see `swapProviders` in `src/testing/`); the shipped app has no switch.
 */
export const SEARCH = Symbol('Search');

/**
 * What to search for: one organization's documents matching every free word and meeting every
 * condition, a page at a time.
 */
export interface SearchInput {
  organizationId: string;
  /**
   * The folders hidden from the person searching (none for the Owner and Admins): their documents
   * are never found.
   */
  hiddenFolderIds: string[];
  /**
   * The membership of the person searching, which a limited document must name to be found; none
   * (`undefined`) for the Owner and Admins, who find every document, and `null` for a plugin,
   * which finds no limited document.
   */
  membershipId: string | null | undefined;
  /**
   * The free words, each with at least one word. With none but negated ones, nothing is ranked:
   * results come newest first.
   */
  words: SplitFreeWord[];
  /** The conditions every result meets. */
  conditions: SearchCondition[];
  /**
   * The search as asked (the words typed and the time zone): a cursor only carries on the search
   * it was made for.
   */
  asked: string;
  /** Where the previous page ended: its `nextCursor`, made by this provider for this search. */
  cursor?: string;
  /** How many results the page holds at most. */
  limit: number;
}

/** A piece of a quote: plain text, `match` when it is a matched word. Never HTML. */
export interface SnippetPart {
  text: string;
  match: boolean;
}

/**
 * A short quote of the file text around matched words, in parts; `cutBefore` and `cutAfter` say
 * whether text was left out before or after it (false at the text's start or end, and for a
 * CSV's whole rows).
 */
export interface SnippetQuote {
  parts: SnippetPart[];
  cutBefore: boolean;
  cutAfter: boolean;
}

/**
 * Up to 3 short quotes of the file text around the matched words; empty when the text matched only
 * past the part that is quoted.
 */
export type Snippet = SnippetQuote[];

/** One result: the document found, and a snippet only when its file text matched. */
interface SearchItem {
  documentId: string;
  snippet?: Snippet;
}

/** One page of results, best first (newest first with no free word), and the cursor of the next page (`null` on the last). */
export interface SearchPage {
  items: SearchItem[];
  nextCursor: string | null;
}

/**
 * Searches one organization's documents. It only ever answers documents of that organization that
 * are in use, and never shortens a page by filtering afterwards. Its cursor is opaque and its own:
 * a broken cursor, or one made for another search, throws {@link SearchCursorInvalidError}.
 */
export interface SearchProvider {
  search(input: SearchInput): Promise<SearchPage>;
}

/** Thrown by a {@link SearchProvider} for a cursor it did not make for this search. */
export class SearchCursorInvalidError extends Error {
  constructor() {
    super('Is not a cursor this search gave out.');
    this.name = 'SearchCursorInvalidError';
  }
}
