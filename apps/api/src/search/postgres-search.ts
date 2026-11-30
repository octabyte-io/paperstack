import { createHash } from 'node:crypto';
import type { SplitFreeWord } from '@paperstack/document-rules';
import { Injectable } from '@nestjs/common';
import { and, desc, eq, type SQL, sql, type SQLWrapper } from 'drizzle-orm';
import { z } from 'zod';
import {
  createdOrder,
  ExactTime,
  listCursor,
  positionOf,
  toPage,
} from '../api-pattern/list-page.js';
import { Database } from '../database/database.js';
import { documents, documentVersions, documentVersionTexts } from '../database/schema/index.js';
import { onlyCurrentVersion } from '../documents/current-version.js';
import { inUse } from '../documents/document-in-use.js';
import { Sight } from '../sight/sight.js';
import { searchConditionSql } from './postgres-conditions.js';
import {
  SearchCursorInvalidError,
  type SearchInput,
  type SearchPage,
  type SearchProvider,
} from './search-provider.js';
import { snippetsOf } from './snippets.js';

/** A short fingerprint of the search as asked, so a cursor only carries on the search it came from. */
const fingerprintOf = (asked: string) =>
  createHash('sha256').update(asked).digest('base64url').slice(0, 22);

/** Where a page of ranked results ends: the last one's rank, created date (exactly) and id. */
const rankedCursor = listCursor(
  z.strictObject({
    rank: z.number(),
    createdAt: ExactTime,
    id: z.uuid(),
    wordsFingerprint: z.string(),
  }),
);

/** Where a page of newest-first results (no free word) ends: the last one's created date and id. */
const newestCursor = listCursor(
  z.strictObject({ createdAt: ExactTime, id: z.uuid(), wordsFingerprint: z.string() }),
);

/**
 * `word` folded as a document's names are (lowercased, without accents, punctuation as spaces,
 * trimmed), its backslashes doubled and each of `escapes`' characters written as given, so none
 * of them keeps its meaning where the folded word goes.
 */
const foldedEscaping = (word: string, escapes: readonly (readonly [string, string])[]): SQL =>
  escapes.reduce<SQL>(
    (folded, [special, escaped]) => sql`replace(${folded}, ${special}, ${escaped})`,
    sql`replace(btrim(search_fold(${word})), '\\', '\\\\')`,
  );

/**
 * Words a document must hold next to each other, in order: one word, or a quoted free word's words.
 */
type Run = readonly string[];

/** The runs of a free word: each of a plain one's words alone, or a quoted one's words together. */
const runsOf = (word: SplitFreeWord): Run[] =>
  word.quoted ? [word.words] : word.words.map((one) => [one]);

/**
 * A document's names (its `search_names`) hold `run` anywhere, its words one space apart and folded
 * the same way. The folded words' own `\`, `%` and `_` are escaped, so they never act as `like`
 * wildcards; trigram "contains" finds them through the search index.
 */
const holds = (run: Run): SQL =>
  sql`${documents.searchNames} like '%' || ${foldedEscaping(run.join(' '), [
    ['%', '\\%'],
    ['_', '\\_'],
  ])} || '%'`;

/**
 * The words of a document's names (its `search_ranks`) that start with `word`, folded the same way,
 * as a full-text prefix query. The folded word is quoted as one lexeme (its own `\` and `'`
 * escaped), so nothing in it acts as a query operator.
 */
const startsWith = (word: string): SQL =>
  sql`to_tsquery('public.search_words'::regconfig, '''' || ${foldedEscaping(word, [["'", "''"]])} || ''':*')`;

/** A query for `run`: words starting with each of its words, next to each other, in order. */
const startsWithRun = (run: Run): SQL =>
  sql.join(
    run.map((word) => sql`(${startsWith(word)})`),
    sql` <-> `,
  );

/** A query for any of `runs`. */
const startsWithAny = (runs: readonly Run[]): SQL =>
  sql.join(
    runs.map((run) => sql`(${startsWithRun(run)})`),
    sql` || `,
  );

/**
 * One of the texts of the version `versionId` (its file text, or a plugin's text) has words
 * starting with `run`'s words, next to each other, in order: all inside that one text. A failed
 * reading (no `tsv`) never does.
 */
const anyTextHolds = (run: Run, versionId: SQLWrapper): SQL =>
  sql`exists (select from ${documentVersionTexts}
    where ${eq(documentVersionTexts.versionId, versionId)}
      and ${documentVersionTexts.tsv} @@ (${startsWithRun(run)}))`;

/**
 * A document matches `word`: its names hold, or a text of its current version (`versionId`) has
 * words starting with, each of the word's runs; different runs may be found in different texts. A
 * negated word is the other way round, a document without any text counting as not matching it.
 */
const matches = (word: SplitFreeWord, versionId: SQLWrapper): SQL => {
  const found = sql.join(
    runsOf(word).map((run) => sql`(${holds(run)} or ${anyTextHolds(run, versionId)})`),
    sql` and `,
  );
  return word.negated ? sql`not coalesce(${found}, false)` : sql`(${found})`;
};

/**
 * How well a document matches `runs` (the words of every free word not negated), as one number in
 * tiers. A document whose names hold any run ranks 1 or more: 1 plus the full-text rank of its
 * names' words starting with any run, weighted by where they are (title, then file name, then
 * description), so a match only inside a word adds nothing. A document found only by the texts of
 * its current version (`versionId`) ranks below 1: its best-matching text's rank (scaled down by
 * the text's length, file text and plugin text weighing the same) as `rank / (1 + rank)`, which
 * keeps the order. A `real`, as Postgres ranks: compared as `float8`, a cursor's rank would never
 * equal the row's again.
 */
const rankOf = (runs: readonly Run[], versionId: SQLWrapper): SQL<number> => {
  const textRank = sql`coalesce((select max(ts_rank(${documentVersionTexts.tsv}, ${startsWithAny(runs)}, 1))
    from ${documentVersionTexts} where ${eq(documentVersionTexts.versionId, versionId)}), 0)`;
  return sql<number>`(case when ${sql.join(runs.map(holds), sql` or `)}
    then 1 + ts_rank(${documents.searchRanks}, ${startsWithAny(runs)})
    else ${textRank} / (1 + ${textRank}) end)::real`;
};

/** Each document's current version (its highest version number), whose texts search reads. */
const currentVersionOf = (database: Database) =>
  onlyCurrentVersion(
    database.db.select({ id: documentVersions.id }).from(documentVersions).$dynamic(),
  ).as('current_version');

/**
 * What a page's documents must match: `where`, reading the texts of the `current` version (joined
 * only when `readsText`), and the fingerprint of the search as asked.
 */
interface Matching {
  where: SQL | undefined;
  current: ReturnType<typeof currentVersionOf>;
  readsText: boolean;
  fingerprint: string;
}

/** The sight `input` searches with: only filtering what is found, as the person sees it. */
function sightOf({ membershipId, hiddenFolderIds }: SearchInput): Sight {
  if (membershipId === undefined) return Sight.everything();
  const hidden = new Set(hiddenFolderIds);
  return membershipId === null ? Sight.ofPlugin(hidden) : Sight.hiding(membershipId, hidden);
}

/**
 * The PostgreSQL search provider: finds an organization's documents in use, outside the hidden
 * folders and not limited to others, where every search word
 * is in the current file name, title or description (even inside a longer word), or starts a word
 * of a text of the current version, its file text or a plugin's (a quoted free word's words next
 * to each other, in order, inside one text), no negated free word matches, and that meet every
 * condition, best match first (rank, then created date and id, newest first); with no free word
 * but negated ones, newest first. An older version's texts never stand in while the current one
 * is not read yet, and a failed reading (no `tsv`) never matches. Each result of the page carries
 * a snippet when a text of its current version matched (see `snippetsOf`).
 */
@Injectable()
export class PostgresSearch implements SearchProvider {
  constructor(private readonly database: Database) {}

  search(input: SearchInput): Promise<SearchPage> {
    const fingerprint = fingerprintOf(input.asked);
    const current = currentVersionOf(this.database);
    const where = and(
      eq(documents.organizationId, input.organizationId),
      inUse(sightOf(input)),
      ...input.conditions.map((condition) => searchConditionSql(this.database.db, condition)),
      ...input.words.map((word) => matches(word, current.id)),
    );
    const matching = { where, current, readsText: input.words.length > 0, fingerprint };
    const runs = input.words.filter((word) => !word.negated).flatMap(runsOf);
    return runs.length === 0 ? this.newest(input, matching) : this.ranked(input, matching, runs);
  }

  /** A page of the documents `matching`, best match for `runs` first. */
  private async ranked(
    { cursor, limit }: SearchInput,
    { where, current, fingerprint }: Matching,
    runs: readonly Run[],
  ): Promise<SearchPage> {
    const position =
      cursor === undefined ? undefined : positionIn(rankedCursor, cursor, fingerprint);
    const rank = rankOf(runs, current.id);
    const after =
      position &&
      sql`(${rank}, ${documents.createdAt}, ${documents.id}) < (${position.rank}::real, ${position.createdAt}::timestamptz, ${position.id}::uuid)`;
    const rows = await this.database.db
      .select({ id: documents.id, rank, position: positionOf(documents.createdAt) })
      .from(documents)
      .leftJoinLateral(current, sql`true`)
      .where(and(where, after))
      .orderBy(desc(rank), desc(documents.createdAt), desc(documents.id))
      .limit(limit + 1);
    const page = toPage(
      rows,
      limit,
      (row) => ({ documentId: row.id }),
      (last) =>
        rankedCursor.encode({
          rank: last.rank,
          createdAt: last.position,
          id: last.id,
          wordsFingerprint: fingerprint,
        }),
    );
    const snippets = await snippetsOf(
      this.database,
      page.items.map((item) => item.documentId),
      startsWithAny(runs),
    );
    return {
      items: page.items.map((item) => ({ ...item, snippet: snippets.get(item.documentId) })),
      nextCursor: page.nextCursor,
    };
  }

  /** A page of the documents `matching`, newest first (created date, then id). */
  private async newest(
    { cursor, limit }: SearchInput,
    { where, current, readsText, fingerprint }: Matching,
  ): Promise<SearchPage> {
    const position =
      cursor === undefined ? undefined : positionIn(newestCursor, cursor, fingerprint);
    const { after, order } = createdOrder(documents, 'desc', position);
    const query = this.database.db
      .select({ id: documents.id, position: positionOf(documents.createdAt) })
      .from(documents)
      .$dynamic();
    const rows = await (readsText ? query.leftJoinLateral(current, sql`true`) : query)
      .where(and(where, after))
      .orderBy(...order)
      .limit(limit + 1);
    return toPage(
      rows,
      limit,
      (row) => ({ documentId: row.id }),
      (last) =>
        newestCursor.encode({
          createdAt: last.position,
          id: last.id,
          wordsFingerprint: fingerprint,
        }),
    );
  }
}

/** Where `cursor` says the previous page ended, if this provider made it in `kind` for this search. */
function positionIn<Position extends { wordsFingerprint: string }>(
  kind: { Cursor: z.ZodType<Position, string> },
  cursor: string,
  fingerprint: string,
): Position {
  const decoded = kind.Cursor.safeParse(cursor);
  if (!decoded.success || decoded.data.wordsFingerprint !== fingerprint) {
    throw new SearchCursorInvalidError();
  }
  return decoded.data;
}
