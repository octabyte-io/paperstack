// Writing a version's OCR status row (ADR 0115). Only OCR's own code writes it: the handler that
// starts a read or the "Run OCR" call that asks for one writes `waiting` ("Read documents" leaves a
// row as it is until its document's item starts), and each page's job item writes `reading` as
// each of its tries starts and how the page ended. The row tells the whole run: each page counts
// its own tries, and the row turns `done` (or `failed`, when a page failed) only once the run's
// last page has ended. The reasons and notes are fixed
// codes, never free text: the "OCR" section owns the sentence for each.
import { createHash } from 'node:crypto';

import type { HandlerContext } from '@octabyte-io/paperstack-plugin-sdk';
import { and, eq, sql } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';

import { ocrStatuses } from './data/ocr-statuses.js';
import { mostPages } from './pages.js';
import type {
  FailedReason,
  NoteCode,
  NoteNumbers,
  RowStatus,
  SkippedReason,
} from './status-codes.js';

/** One version OCR reads: its document, its id and the number the API addresses it by. */
export interface VersionToRead {
  readonly documentId: string;
  readonly versionId: string;
  readonly number: number;
}

/** One version's OCR status row, as kept. */
export type StatusRow = typeof ocrStatuses.$inferSelect;

/** What a row is set to: any of its columns but the ones naming its version. */
type RowValues = Partial<
  Omit<typeof ocrStatuses.$inferInsert, 'organizationId' | 'versionId' | 'documentId'>
>;

const rowOf = (versionId: string) => eq(ocrStatuses.versionId, versionId);

/** The columns naming `version` in its row. */
const keysOf = (version: VersionToRead) => ({
  versionId: version.versionId,
  documentId: version.documentId,
  versionNumber: version.number,
});

/**
 * Writes `version`'s row: a new one with `values`, or the row already there set to `set` (left as
 * it is when `set` is undefined).
 */
const upsert = (
  ctx: HandlerContext,
  version: VersionToRead,
  values: RowValues & { status: RowStatus },
  set?: PgUpdateSetSource<typeof ocrStatuses>,
) => {
  const insert = ctx.db.insert(ocrStatuses).values({ ...keysOf(version), ...values });
  return set === undefined
    ? insert.onConflictDoNothing()
    : insert.onConflictDoUpdate({
        target: [ocrStatuses.organizationId, ocrStatuses.versionId],
        set,
      });
};

/**
 * The id OCR keeps version `number` of document `documentId` under when no event named it (it was
 * uploaded while OCR was off): the API names versions by number only, so OCR makes one, the same
 * each time, from the document and the number.
 */
function madeVersionId(documentId: string, number: number): string {
  const hex = createHash('sha256')
    .update(`ocr-version:${documentId}:${String(number)}`)
    .digest('hex');
  // Shaped as a name-based UUID (version 5 bits, RFC 4122 variant).
  const variant = ((Number.parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Version `number` of document `documentId` as OCR keeps it, given its row `row` (if any). */
export const versionToRead = (
  documentId: string,
  number: number,
  row: StatusRow | undefined,
): VersionToRead => ({
  documentId,
  number,
  versionId: row?.versionId ?? madeVersionId(documentId, number),
});

/**
 * Writes `version` as `waiting`, a read started automatically. A row already there stays as it is:
 * an event delivered again never puts a read back.
 */
export async function markWaiting(ctx: HandlerContext, version: VersionToRead): Promise<void> {
  await upsert(ctx, version, { status: 'waiting' });
}

/**
 * Writes `version` as `waiting` for a new read, given its row `before` (none when OCR never read
 * it): `asked` when a person pressed "Run OCR". A read already waiting is only marked asked for
 * when it now is, and one reading now is left as it is: the run that reads it is the one a start
 * with its key answers. The words an earlier read handed in stay until the new read hands in its
 * own.
 */
export async function markQueued(
  ctx: HandlerContext,
  version: VersionToRead,
  before: StatusRow | undefined,
  asked: boolean,
): Promise<void> {
  if (before?.status === 'reading') return;
  if (before?.status === 'waiting') {
    if (asked) await ctx.db.update(ocrStatuses).set({ asked }).where(rowOf(version.versionId));
    return;
  }
  const queued = {
    status: 'waiting',
    reason: null,
    missingLanguages: [],
    note: null,
    noteNumbers: null,
    pageTries: {},
    pageEnds: {},
    statusAt: new Date(),
    asked,
  } satisfies RowValues;
  await upsert(ctx, version, queued, queued);
}

/**
 * Writes `version` as skipped for `reason`, an automatic read it started not reading it. A row
 * already there stays as it is: an event delivered again never puts a read back.
 */
export async function markSkippedAtStart(
  ctx: HandlerContext,
  version: VersionToRead,
  reason: SkippedReason,
): Promise<void> {
  await upsert(ctx, version, skippedNow(reason));
}

/** A row's values as a read ends skipped for `reason`, now. */
function skippedNow(reason: SkippedReason) {
  const now = new Date();
  return {
    status: 'skipped',
    reason,
    note: null,
    noteNumbers: null,
    statusAt: now,
    finishedAt: now,
  } satisfies RowValues;
}

/**
 * Writes `version`, waiting for an automatic read, as skipped for `reason`, unless a person asked
 * for it to be read meanwhile ("Run OCR" marks the waiting row asked for): answers whether it was
 * skipped.
 */
export async function markSkippedUnlessAsked(
  ctx: HandlerContext,
  versionId: string,
  reason: SkippedReason,
): Promise<boolean> {
  const rows = await ctx.db
    .update(ocrStatuses)
    .set(skippedNow(reason))
    .where(and(rowOf(versionId), eq(ocrStatuses.asked, false)))
    .returning({ versionId: ocrStatuses.versionId });
  return rows.length > 0;
}

/** Puts version `versionId`'s row back as it was, `before` (none: no row), when no read started. */
export async function putBack(
  ctx: HandlerContext,
  versionId: string,
  before: StatusRow | undefined,
): Promise<void> {
  if (before === undefined) {
    await ctx.db.delete(ocrStatuses).where(rowOf(versionId));
    return;
  }
  const { status, reason, missingLanguages, note, noteNumbers, languages, pages } = before;
  const { pagesInFile, pagesWithText } = before;
  const { pageTries, pageEnds, statusAt, finishedAt, asked, textSavedAt } = before;
  await ctx.db
    .update(ocrStatuses)
    .set({
      status,
      reason,
      missingLanguages,
      note,
      noteNumbers,
      languages,
      pages,
      pagesInFile,
      pagesWithText,
      pageTries,
      pageEnds,
      statusAt,
      finishedAt,
      asked,
      textSavedAt,
    })
    .where(rowOf(versionId));
}

/** A try of a page's read as it starts: which try of that page it is, and when words were last handed in. */
export interface TryStarted {
  /** Which try of its page this is, the first being 1: the SDK doesn't tell a step, so the row counts them. */
  readonly tries: number;
  /** When OCR last handed in words for the version, by this read or an earlier one; null if never. */
  readonly textSavedAt: Date | null;
}

/**
 * Writes `version` as `reading` in `languages` (Tesseract's codes, in option order) as a try of its
 * page `page` starts, answering which try it is.
 */
export async function markReading(
  ctx: HandlerContext,
  version: VersionToRead,
  page: number,
  languages: readonly string[],
): Promise<TryStarted> {
  const key = String(page);
  const [row] = await upsert(
    ctx,
    version,
    { status: 'reading', languages: [...languages], pageTries: { [key]: 1 } },
    {
      status: 'reading',
      reason: null,
      missingLanguages: [],
      languages: [...languages],
      statusAt: new Date(),
      pageTries: sql`${ocrStatuses.pageTries} || jsonb_build_object(${key}::text, coalesce((${ocrStatuses.pageTries} ->> ${key}::text)::int, 0) + 1)`,
    },
  ).returning({ pageTries: ocrStatuses.pageTries, textSavedAt: ocrStatuses.textSavedAt });
  return { tries: row?.pageTries[key] ?? 1, textSavedAt: row?.textSavedAt ?? null };
}

/** What a read's listing found: how many pages the file has, and how many of them it reads. */
export interface PagesListed {
  readonly pagesInFile: number;
  /** How many of the pages looked at (at most {@link mostPages}) already had text, left alone. */
  readonly pagesWithText: number;
  /** How many pages the read reads. */
  readonly pagesToRead: number;
}

/** How a listing is kept on a row, beyond what it found. */
export interface ListingKept {
  /** Keeps the pages' tries, for a listing done again by a try of the same item. */
  readonly keepTries?: boolean;
  /** Marks the read asked for, for a read a person asked for that wrote no `waiting` row first. */
  readonly asked?: boolean;
}

/**
 * Keeps on `version`'s row how many pages its read's listing found (the pages it reads are the
 * row's page count while it reads), so the run knows when its last page has ended, and forgets
 * how the pages of an earlier listing ended. A new run forgets the pages' tries too, unless
 * `keepTries`.
 */
export async function markListed(
  ctx: HandlerContext,
  version: VersionToRead,
  listed: PagesListed,
  { keepTries = false, asked = false }: ListingKept = {},
): Promise<void> {
  const counts = {
    pagesInFile: listed.pagesInFile,
    pagesWithText: listed.pagesWithText,
    pages: listed.pagesToRead,
    pageEnds: {},
    ...(keepTries ? {} : { pageTries: {} }),
    ...(asked ? { asked } : {}),
  } satisfies RowValues;
  await upsert(ctx, version, { status: 'waiting', ...counts }, counts);
}

/** Writes `versionId` back as `waiting`: its try failed and will be tried again. */
export async function markWaitingAgain(ctx: HandlerContext, versionId: string): Promise<void> {
  await ctx.db
    .update(ocrStatuses)
    .set({ status: 'waiting', statusAt: new Date() })
    .where(rowOf(versionId));
}

/** How one page's read ended. */
export type PageEnd =
  | {
      readonly kind: 'done';
      /** The languages the page was read in. */
      readonly languages: readonly string[];
      /** When OCR handed in the words; null when none were, leaving the time as it is. */
      readonly textSavedAt: Date | null;
      /** Whether OCR handed in an empty text, clearing the words an earlier read handed in. */
      readonly textCleared?: boolean;
    }
  | {
      readonly kind: 'failed';
      readonly reason: FailedReason;
      /** For `language_missing`: the ticked languages with no file. */
      readonly missingLanguages?: readonly string[];
    };

/** How a run ended, once its last page did. */
export type RunEnd =
  | {
      readonly status: 'done';
      /** How many pages were read. */
      readonly pages: number;
      /** Why not every page looked at was read, when some weren't; none when all were. */
      readonly note: { readonly code: NoteCode; readonly numbers: NoteNumbers } | null;
    }
  | { readonly status: 'failed'; readonly reason: FailedReason };

/** What a row keeps of a run's pages, to tell how the run ended. */
interface RunPages {
  readonly pagesInFile: number | null;
  readonly pagesWithText: number | null;
  readonly pageEnds: Readonly<Record<string, 'done' | FailedReason>>;
}

/**
 * How a run whose pages ended as `pageEnds` ended: `failed` with the first failed page's reason
 * when no page could be read, else `done`, with a note when the file went past the page limit or
 * some pages weren't read (they already had text, were too big, too slow or failed).
 */
function runEndOf({ pagesInFile, pagesWithText, pageEnds }: RunPages): RunEnd {
  const ends = Object.entries(pageEnds)
    .toSorted(([a], [b]) => Number(a) - Number(b))
    .map(([, how]) => how);
  const counted = (wanted: 'done' | FailedReason) => ends.filter((how) => how === wanted).length;
  const read = counted('done');
  const firstFailed = ends.find((how) => how !== 'done');
  if (read === 0 && firstFailed !== undefined) return { status: 'failed', reason: firstFailed };
  const inFile = pagesInFile ?? 0;
  const lookedAt = Math.min(inFile, mostPages);
  const tooBig = counted('page_too_big');
  const tooSlow = counted('took_too_long');
  const withText = pagesWithText ?? 0;
  const failed = ends.length - read - tooBig - tooSlow;
  const notRead = { withText, tooBig, tooSlow, failed } satisfies NoteNumbers;
  if (inFile > mostPages) {
    const numbers = { read, lookedAt, total: inFile, most: mostPages, ...notRead };
    return { status: 'done', pages: read, note: { code: 'first_pages', numbers } };
  }
  if (read >= lookedAt) return { status: 'done', pages: read, note: null };
  const numbers = { read, total: lookedAt, ...notRead } satisfies NoteNumbers;
  return { status: 'done', pages: read, note: { code: 'some_pages', numbers } };
}

/**
 * Keeps on `versionId`'s row how its page `page` ended, answering how the run ended when that was
 * its last page to end (else nothing). One update, so pages ending at once each see the other's
 * end, and only the last sees every page ended.
 */
export async function markPageEnded(
  ctx: HandlerContext,
  versionId: string,
  page: number,
  end: PageEnd,
): Promise<RunEnd | undefined> {
  const key = String(page);
  const ended = end.kind === 'done' ? 'done' : end.reason;
  const text =
    end.kind !== 'done'
      ? end.missingLanguages === undefined
        ? {}
        : { missingLanguages: [...end.missingLanguages] }
      : {
          languages: [...end.languages],
          ...(end.textSavedAt === null ? {} : { textSavedAt: end.textSavedAt }),
          ...(end.textCleared === true ? { textSavedAt: null } : {}),
        };
  const [row] = await ctx.db
    .update(ocrStatuses)
    .set({
      pageEnds: sql`${ocrStatuses.pageEnds} || jsonb_build_object(${key}::text, ${ended}::text)`,
      ...text,
    })
    .where(rowOf(versionId))
    .returning({
      pageEnds: ocrStatuses.pageEnds,
      pagesInFile: ocrStatuses.pagesInFile,
      pagesWithText: ocrStatuses.pagesWithText,
    });
  if (row === undefined) return undefined;
  const toRead = Math.min(row.pagesInFile ?? 0, mostPages) - (row.pagesWithText ?? 0);
  return Object.keys(row.pageEnds).length >= toRead ? runEndOf(row) : undefined;
}

/** Writes `versionId` as ended `end`: `done`, with its page count and note, or `failed`. */
export async function markEnded(ctx: HandlerContext, versionId: string, end: RunEnd) {
  const now = new Date();
  const ended =
    end.status === 'done'
      ? {
          status: end.status,
          reason: null,
          note: end.note?.code ?? null,
          noteNumbers: end.note?.numbers ?? null,
          pages: end.pages,
          statusAt: now,
          finishedAt: now,
        }
      : { status: end.status, reason: end.reason, statusAt: now };
  await ctx.db.update(ocrStatuses).set(ended).where(rowOf(versionId));
}

/** Writes `version` as `failed`, for `reason` (its row written if it has none). */
export async function markFailed(
  ctx: HandlerContext,
  version: VersionToRead,
  reason: FailedReason,
): Promise<void> {
  const failed = { status: 'failed', reason, statusAt: new Date() } satisfies RowValues;
  await upsert(ctx, version, failed, failed);
}

/** Writes `version` as `skipped` for `reason`: its read is over, with nothing to read. */
export async function markSkipped(
  ctx: HandlerContext,
  version: VersionToRead,
  reason: SkippedReason,
): Promise<void> {
  const skipped = skippedNow(reason);
  await upsert(ctx, version, skipped, skipped);
}

/**
 * Writes `versionId` as `skipped`, "The document was moved to the trash…": its document went out of
 * OCR's sight while it was read. Only a row already there is written, so a document deleted for
 * good (its rows forgotten) gets none back.
 */
export async function markGone(ctx: HandlerContext, versionId: string): Promise<void> {
  await ctx.db.update(ocrStatuses).set(skippedNow('document_gone')).where(rowOf(versionId));
}

/**
 * Writes `version` as `failed` before reading it in `languages` (its row written if it has none),
 * for the ticked languages `missing` have no file.
 */
export async function markLanguageMissing(
  ctx: HandlerContext,
  version: VersionToRead,
  languages: readonly string[],
  missing: readonly string[],
): Promise<void> {
  const failed = {
    status: 'failed',
    reason: 'language_missing',
    languages: [...languages],
    missingLanguages: [...missing],
    statusAt: new Date(),
  } satisfies RowValues;
  await upsert(ctx, version, failed, failed);
}

/** Forgets the rows of document `documentId`: it was deleted for good. */
export async function forgetDocument(ctx: HandlerContext, documentId: string): Promise<void> {
  await ctx.db.delete(ocrStatuses).where(eq(ocrStatuses.documentId, documentId));
}

/** The row of version number `number` of document `documentId`, if OCR has one. */
export async function statusRowOf(ctx: HandlerContext, documentId: string, number: number) {
  const [row] = await ctx.db
    .select()
    .from(ocrStatuses)
    .where(and(eq(ocrStatuses.documentId, documentId), eq(ocrStatuses.versionNumber, number)))
    .limit(1);
  return row;
}
