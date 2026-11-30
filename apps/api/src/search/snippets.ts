import { and, asc, eq, inArray, type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { documents, documentVersions, documentVersionTexts } from '../database/schema/index.js';
import { onlyCurrentVersion } from '../documents/current-version.js';
import { csvType } from '../file-texts/text-types.js';
import { cellSeparator } from '../file-texts/tidy-text.js';
import type { Snippet, SnippetPart, SnippetQuote } from './search-provider.js';

/** How many characters from the start of a file text are quoted: `ts_headline` is slow on more. */
const quotedCharacters = 100_000;

/** The most quotes a snippet holds. */
const maxQuotes = 3;

// Markers around matched words and between quotes, and a stand-in for `<`. All are control
// characters, which file text never holds (the tidy-up drops them), so nothing inside a file can
// pass for one. `<` is stood in for while `ts_headline` runs, as it would drop anything that looks
// like an HTML tag (`<b>`) from a quote instead of keeping it as letters.
const matchStart = '\u0001';
const matchStop = '\u0002';
const betweenQuotes = '\u0003';
const lessThan = '\u0004';

/** About 14 words around matched words per quote, up to 3 quotes. */
const quoteOptions = `StartSel=${matchStart}, StopSel=${matchStop}, MaxFragments=${String(maxQuotes)}, MaxWords=14, MinWords=5, FragmentDelimiter=${betweenQuotes}`;

/** A whole CSV row, every matched word marked. */
const rowOptions = `StartSel=${matchStart}, StopSel=${matchStop}, HighlightAll=true`;

/**
 * How many characters of the quoted text's start and end are sent back to tell whether a quote
 * starts or ends the text: far more than a quote of about 14 words.
 */
const edgeCharacters = 2_000;

/** A document's current file text, quoted by `ts_headline`. */
// A type, not an interface: `execute` wants rows indexable by any string.
type QuotedText = {
  documentId: string;
  /** A CSV's header row (its first line); null for other types. */
  header: string | null;
  /** A CSV's first matching rows after the header, marked; null for other types. */
  rows: string[] | null;
  /** The quotes around matched words, marked, joined by `betweenQuotes`. */
  quotes: string;
  /** The first characters of the quoted text. */
  head: string;
  /** The last characters of the quoted text. */
  tail: string;
  /** Whether the text goes on past the quoted characters. */
  longer: boolean;
};

/**
 * The one text of the version `versionId` (a column) a snippet quotes: of its texts holding a word
 * of `query` (its file text, or a plugin's), the best match, the file text winning a tie, as a
 * subquery to join laterally. One text only, so a snippet never joins words from two texts.
 */
const bestTextOf = (database: Database, versionId: SQLWrapper, query: SQL) =>
  database.db
    .select({
      config: documentVersionTexts.config,
      body: documentVersionTexts.body,
      fromFile: sql<boolean>`${documentVersionTexts.source} = 'file'`.as('from_file'),
    })
    .from(documentVersionTexts)
    .where(
      and(
        eq(documentVersionTexts.versionId, versionId),
        sql`${documentVersionTexts.tsv} @@ (${query})`,
      ),
    )
    .orderBy(
      sql`ts_rank(${documentVersionTexts.tsv}, (${query}), 1) desc`,
      sql`${documentVersionTexts.source} = 'file' desc`,
      asc(documentVersionTexts.pluginName),
    )
    .limit(1)
    .as('best_text');

/**
 * The snippets of the documents `documentIds` whose current version has a text holding a word of
 * `query`, by document id: quotes of the first 100,000 characters of its best-matching text (see
 * `bestTextOf`) around the matched words, built by `ts_headline`, its markers split into plain
 * parts. A CSV's quotes from its file text are its first matching rows, each cell named by its
 * column from the header row (only here, never in the stored text). A document whose text matched
 * only past the quoted characters gets an empty snippet.
 */
export async function snippetsOf(
  database: Database,
  documentIds: readonly string[],
  query: SQL,
): Promise<Map<string, Snippet>> {
  if (documentIds.length === 0) return new Map();
  const current = onlyCurrentVersion(
    database.db
      .select({ id: documentVersions.id, mimeType: documentVersions.mimeType })
      .from(documentVersions)
      .$dynamic(),
  ).as('current');
  const best = bestTextOf(database, current.id, query);
  const matched = database.db
    .select({
      documentId: documents.id,
      // Only the file's own text is a CSV's rows; a plugin's text is quoted as plain text.
      mimeType: sql`case when ${best.fromFile} then ${current.mimeType} end`,
      config: best.config,
      body: sql`replace(left(${best.body}, ${quotedCharacters}), '<', ${lessThan})`,
      longer: sql`length(${best.body}) > ${quotedCharacters}`,
      query: sql`(${query})`,
    })
    .from(documents)
    .innerJoinLateral(current, sql`true`)
    .innerJoinLateral(best, sql`true`)
    .where(inArray(documents.id, [...documentIds]));
  const { rows } = await database.db.execute<QuotedText>(sql`
    with matched (document_id, mime_type, config, body, longer, query) as (${matched})
    select document_id::text as "documentId",
           case when mime_type = ${csvType} then split_part(body, E'\\n', 1) end as header,
           case when mime_type = ${csvType} then array(
             select ts_headline(config, line.text, query, ${rowOptions})
             from regexp_split_to_table(body, E'\\n') with ordinality as line(text, at)
             where line.at > 1 and to_tsvector(config, line.text) @@ query
             order by line.at
             limit ${maxQuotes}
           ) end as rows,
           ts_headline(config, body, query, ${quoteOptions}) as quotes,
           left(body, ${edgeCharacters}) as head,
           right(body, ${edgeCharacters}) as tail,
           longer
    from matched`);
  return new Map(rows.map((row) => [row.documentId, snippetOf(row)]));
}

/**
 * A document's snippet from its marked quotes (a CSV's whole rows when any matched, nothing left
 * out around them), keeping only the quotes that hold a match.
 */
function snippetOf({ header, rows, quotes, head, tail, longer }: QuotedText): Snippet {
  const snippet: SnippetQuote[] =
    header !== null && rows !== null && rows.length > 0
      ? rows.map((row) => ({
          parts: partsOf(namedCells(header, row)),
          cutBefore: false,
          cutAfter: false,
        }))
      : quotes.split(betweenQuotes).map((quote) => {
          const parts = partsOf(quote);
          const text = parts.map((part) => part.text).join('');
          return {
            parts,
            cutBefore: !alike(text, head, (a, b) => a.startsWith(b)),
            cutAfter: longer || !alike(text, tail, (a, b) => a.endsWith(b)),
          };
        });
  return snippet.filter((quote) => quote.parts.some((part) => part.match)).slice(0, maxQuotes);
}

/**
 * Whether the quote `text` and the text's edge `edge` line up at that edge (`holds`), going by
 * their letters and digits only (a quote leaves out the punctuation after its last word): the
 * shorter of the two is the start (or end) of the longer, as a quote is a piece of the text.
 */
function alike(text: string, edge: string, holds: (longer: string, shorter: string) => boolean) {
  const quoted = lettersAndDigits(text);
  const edged = lettersAndDigits(edge);
  return quoted.length >= edged.length ? holds(quoted, edged) : holds(edged, quoted);
}

/** `text`'s letters and digits only. */
function lettersAndDigits(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, '');
}

/** A CSV row with each cell named by its column in `header`: `Company: Acme Corp · City: München`. */
function namedCells(header: string, row: string): string {
  const names = header.split(cellSeparator);
  return row
    .split(cellSeparator)
    .map((cell, at) => {
      const name = names[at] ?? '';
      return name === '' ? cell : `${name}: ${cell}`;
    })
    .join(cellSeparator);
}

/**
 * The parts of a quote marked by `ts_headline`: matched words (between `matchStart` and
 * `matchStop`) and the plain text around them, `<` given back, white space squeezed to one space.
 */
function partsOf(marked: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  const text = plain(marked);
  for (const [at, piece] of text.split(matchStart).entries()) {
    const [inside = '', after = ''] = at === 0 ? ['', piece] : piece.split(matchStop);
    add(parts, { text: inside, match: true });
    add(parts, { text: after, match: false });
  }
  return parts;
}

/** `text` as quotes are shown: `<` given back, white space squeezed to one space, trimmed. */
function plain(text: string): string {
  return text.replaceAll(lessThan, '<').replace(/\s+/g, ' ').trim();
}

/** Adds `part` to `parts`, joined to the last part when both are matches or both are not. */
function add(parts: SnippetPart[], part: SnippetPart): void {
  if (part.text === '') return;
  const last = parts.at(-1);
  if (last?.match === part.match) last.text += part.text;
  else parts.push(part);
}
