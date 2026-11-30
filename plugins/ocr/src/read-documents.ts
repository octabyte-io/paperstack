// The "Read documents" job, which OCR's two catch-up commands start, each with its own fixed input
// naming the set of documents its listing step lists: `not_read` ("Read documents not read yet")
// those whose current version OCR never read or skipped while Auto OCR was off, `other_languages`
// ("Read again in the current languages") those read in other languages than the ones ticked now,
// or failed because a ticked language wasn't installed. Either lists only documents the plugin can
// see, not in the trash, of a type OCR reads, by their current version. The "Read with OCR" list
// action starts it with no set, its items the selected documents, and it reads exactly those of a
// type OCR reads, leaving any other as it is. The listing writes nothing: each document keeps its
// status until its own item starts. That item reads the document's current version as a person
// asked for it, as "Read text" reads (a job can't start runs of its own): it lists the version's
// pages and adds one item per page to the run, right after itself, each read in the languages
// saved as it starts and tried on its own. So a file of any length is read whole, a restart
// carries on at the next page, one file that can't be read fails alone, with its reason, and a
// Stop leaves the documents not reached yet as they were.
import type { HandlerContext, PluginJobCode, JsonValue } from '@octabyte-io/paperstack-plugin-sdk';
import { inArray } from 'drizzle-orm';

import { ocrStatuses } from './data/ocr-statuses.js';
import type { StatusRow } from './ocr-status.js';
import { readTypes } from './pages.js';
import { languagesOf, pageItemParts, readCurrentVersion, readListedPage } from './read-text.js';

/** Which documents a run's listing step lists, by its current version's OCR status row. */
type DocumentSet = 'not_read' | 'other_languages';

/** The most documents a page of the list may hold, which makes the fewest calls. */
const pageSize = 100;

/** The set a run's fixed input names; none when it was started with its items given. */
function setOf(input: JsonValue): DocumentSet | undefined {
  const set = (input as { set?: unknown } | null)?.set;
  return set === 'not_read' || set === 'other_languages' ? set : undefined;
}

/** Whether `a` and `b` hold the same languages, in any order. */
const sameLanguages = (a: readonly string[], b: readonly string[]) =>
  new Set(a).size === new Set(b).size && a.every((code) => b.includes(code));

/**
 * Whether a current version whose row is `row` (none when OCR never read it) is in set `set`, the
 * languages ticked now being `languages`.
 */
function inSet(
  set: DocumentSet,
  row: StatusRow | undefined,
  languages: readonly string[],
): boolean {
  if (set === 'not_read') {
    return row === undefined || (row.status === 'skipped' && row.reason === 'auto_ocr_off');
  }
  if (row?.status === 'done') return !sameLanguages(row.languages, languages);
  return row?.status === 'failed' && row.reason === 'language_missing';
}

/** The key a row of version `versionNumber` of document `documentId` is found by. */
const versionKey = (documentId: string, versionNumber: number) =>
  `${documentId}:${String(versionNumber)}`;

/** The rows of the documents `documentIds`, by {@link versionKey}. */
async function rowsOf(ctx: HandlerContext, documentIds: string[]) {
  const rows =
    documentIds.length === 0
      ? []
      : await ctx.db.select().from(ocrStatuses).where(inArray(ocrStatuses.documentId, documentIds));
  return new Map(rows.map((row) => [versionKey(row.documentId, row.versionNumber), row]));
}

export const readDocuments: PluginJobCode = {
  async items(input, ctx) {
    const set = setOf(input);
    if (set === undefined) return [];
    const languages = languagesOf(ctx);
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await ctx.api.documents.list({
        query: { limit: pageSize, ...(cursor === undefined ? {} : { cursor }) },
      });
      const documents = page.items.filter((document) => readTypes.has(document.mimeType));
      const rows = await rowsOf(
        ctx,
        documents.map((document) => document.id),
      );
      for (const document of documents) {
        const row = rows.get(versionKey(document.id, document.versionNumber));
        if (inSet(set, row, languages)) ids.push(document.id);
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    return ids;
  },

  // A document's item reads it as it is now, its current version, adding an item per page; a page
  // item reads that page.
  run(item, _input, ctx) {
    const page = pageItemParts(item);
    return page === undefined ? readCurrentVersion(ctx, item) : readListedPage(ctx, page);
  },
};
