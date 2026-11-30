import { SearchWords, UnderstoodWord } from '@paperstack/document-rules';
import { z } from 'zod';
import { PageLimit } from '../api-pattern/list-page.js';
import { TimeZone } from '../api-pattern/time-zone.js';
import { Document } from '../documents/documents.schemas.js';

/**
 * A search: its words, the zone days are judged in (`tz`), where to go on from (`cursor`, from the
 * previous page) and how many to send.
 */
export const SearchRequest = z.strictObject({
  q: SearchWords,
  tz: TimeZone.default('UTC'),
  cursor: z
    .string()
    .optional()
    .meta({ description: "The previous page's `nextCursor`, made for the same `q` and `tz`." }),
  limit: PageLimit,
});

export type SearchRequest = z.infer<typeof SearchRequest>;

/**
 * A quote of the file text around the matched words, in parts (`match` marks a matched word), and
 * whether text was left out before or after it.
 */
const SnippetQuote = z
  .object({
    parts: z.array(z.object({ text: z.string(), match: z.boolean() })),
    cutBefore: z.boolean().meta({
      description: 'Text was left out before the quote: false when it starts the file text.',
    }),
    cutAfter: z.boolean().meta({
      description: 'Text was left out after the quote: false when it ends the file text.',
    }),
  })
  .meta({ id: 'SnippetQuote' });

/**
 * One result: the same document item as the documents list, and, only when its file text matched,
 * a `snippet` of up to 3 quotes of that text around the matched words. Plain text, never HTML.
 */
const SearchResult = Document.extend({
  snippet: z.array(SnippetQuote).optional().meta({
    description:
      'Up to 3 quotes of the file text around the matched words, present only when the file text matched; empty when it matched only past the first 100,000 characters, which are the only ones quoted. Each quote is a list of parts; a part with `match: true` holds a matched word. A CSV quote is one whole row, each cell named by its column. Plain text, never HTML.',
  }),
}).meta({ id: 'SearchResult' });

/**
 * A page of results, best first (newest first with only key words): each the documents list's
 * item, with a snippet when the file text matched, and every search word as understood.
 */
export const SearchResults = z
  .object({
    items: z.array(SearchResult),
    nextCursor: z.string().nullable(),
    words: z.array(UnderstoodWord),
  })
  .meta({ id: 'SearchResults' });

export type SearchResults = z.infer<typeof SearchResults>;
