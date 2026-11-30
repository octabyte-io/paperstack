// The "Read text" job, OCR's one job for reading a version, whatever its file kind: a new upload of
// a type OCR reads, or a new version of one (uploaded or restored), starts one run, keyed by its
// version. The run's listing step downloads the version and lists one job item per page that needs
// reading (an automatic read leaves alone a PDF page that already has typed text); each page's
// item downloads it again, draws its page, reads it with the provider and languages the settings
// name as it starts, keeps the page's words in the plugin data and hands in every page read so far
// as the plugin's text for the version, which search then finds. Each item stands on its own, so a
// plugin process restarting in the middle of a run carries on at the next page and the pages
// already read keep their words. Each item keeps the version's OCR status row as it goes:
// `waiting` when the run is started, `reading` while a try of a page runs, and how each page ended;
// once the run's last page has ended the row is `done` (with a note when some pages weren't read),
// or `failed` when no page could be read. A file whose every page already has text is `skipped`.
// Only the first 500 pages are looked at.
// Before each page the item checks its version is still the current one: once a newer version is
// added, the older run reads no more pages and its row is `skipped`. While the Auto OCR setting is
// off, an automatic read doesn't read: the version is written `skipped` (Auto OCR was off), as its
// event arrives or as its run starts; a read a person asked for always reads.
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

import {
  GiveUp,
  type HandlerContext,
  ItemFailed,
  type JobContext,
  type PluginJobCode,
  type JsonValue,
  type PaperStackEvent,
  refusalOf,
} from '@octabyte-io/paperstack-plugin-sdk';
import { and, asc, eq, sql } from 'drizzle-orm';

import { pageTexts } from './data/page-texts.js';
import { afterFailedTry, triesInAll } from './failed-try.js';
import { ImageTooBig } from './image-header.js';
import { findLanguages, LanguageMissing } from './installed-languages.js';
import { pickProvider, type Recognized } from './ocr-provider.js';
import {
  markEnded,
  markFailed,
  markGone,
  markLanguageMissing,
  markListed,
  markPageEnded,
  markReading,
  markSkipped,
  markSkippedAtStart,
  markSkippedUnlessAsked,
  markWaiting,
  markWaitingAgain,
  type PageEnd,
  type ListingKept,
  type PagesListed,
  statusRowOf,
  versionToRead,
  type VersionToRead,
} from './ocr-status.js';
import { mostPages, type PageKind, pageKindOf } from './pages.js';
import { CantOpenPdf } from './pdf-pages.js';
import { MissingProgram } from './programs.js';
import type { FailedReason } from './status-codes.js';
import { inTryFolder } from './try-folders.js';
import { tickedLanguages } from './ticked-languages.js';
import { TookTooLong, UnreadableImage } from './unreadable-image.js';

/**
 * The languages a page's read starts with: the Languages setting's ticked codes, in its options'
 * order (only its options ever get here: PaperStack refuses any other value when saving), English
 * if none, as a read needs at least one.
 */
export const languagesOf = (ctx: HandlerContext): string[] => tickedLanguages(ctx, ['eng']);

/**
 * The longest drawing a page and reading it may take in one try, in milliseconds: 25 seconds, inside
 * a try's 30. Drawing counts against it, and the OCR provider gets what is left.
 */
const readingTimeMs = 25_000;

/**
 * How a read came about: `automatic` (OCR started it, as for a new upload) or `asked` (a person
 * pressed "Run OCR"). An asked-for read is never skipped by the rules automatic reads follow
 * ("already has text", Auto OCR off), only by the size and page limits.
 */
type ReadHow = 'automatic' | 'asked';

/** The version a read reads, and how the read came about. */
interface VersionRead {
  readonly documentId: string;
  /** The version's number, which the API addresses it by and which never changes. */
  readonly number: number;
  /** Its type, as PaperStack detected it. */
  readonly mimeType: string;
  readonly how: ReadHow;
}

/** What a "Read text" run reads: a version, named by its id too, and how the read came about. */
export type RunRead = VersionRead & VersionToRead;

/**
 * Whether the Auto OCR setting is off as a step starts: an automatic read then doesn't read. Only
 * a saved "off" turns it off; nothing saved means its default, on.
 */
const autoOcrOff = (ctx: HandlerContext) => ctx.settings.autoOcr === false;

/**
 * Whether automatic read `read`, waiting until now, ends skipped as its run starts: Auto OCR is off
 * and no person asked for the version to be read meanwhile. An asked-for read is never skipped.
 */
const skippedAsItStarts = async (ctx: HandlerContext, read: RunRead) =>
  read.how === 'automatic' &&
  autoOcrOff(ctx) &&
  (await markSkippedUnlessAsked(ctx, read.versionId, 'auto_ocr_off'));

/**
 * Starts a "Read text" run on `read`, keyed by its version, so a start while a run of the version
 * is waiting or running answers that run instead of reading it twice at once.
 */
export const startReadText = (ctx: HandlerContext, read: RunRead): Promise<string> =>
  ctx.jobs.start('read-text', { ...read }, { key: read.versionId });

/**
 * Document `documentId` as the API answers it, or nothing when it is gone or OCR can't see it
 * (`404`); gives up when OCR lacks the scope to read it.
 */
async function documentOrNothing(ctx: HandlerContext, documentId: string) {
  try {
    return await ctx.api.documents.get({ path: { id: documentId } });
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal?.status === 404) return undefined;
    if (refusal?.code === 'insufficient_scope') throw new GiveUp(refusal.detail);
    throw error;
  }
}

/**
 * Starts the automatic read of `read`, a version an event just named: writes it `waiting` and
 * starts its "Read text" run, or, with Auto OCR off, writes it skipped instead, starting no run.
 */
async function startAutomaticRead(ctx: HandlerContext, read: RunRead): Promise<void> {
  if (autoOcrOff(ctx)) {
    await markSkippedAtStart(ctx, read, 'auto_ocr_off');
    return;
  }
  await markWaiting(ctx, read);
  await startReadText(ctx, read);
}

/**
 * On `document.created`: when PaperStack detected the new document as a type OCR reads, writes its
 * first version `waiting` and starts an automatic "Read text" run on it, keyed by that version so
 * an event delivered twice finds the run already there. With Auto OCR off it writes the version
 * skipped instead, starting no run. Any other type, or a document already gone, ends quietly. The
 * file name never decides.
 */
export async function startReading(
  event: PaperStackEvent<'document.created', 1>,
  ctx: HandlerContext,
): Promise<void> {
  const documentId = event.subject.id;
  const document = await documentOrNothing(ctx, documentId);
  if (!document || !pageKindOf(document.mimeType)) return;
  // A new document's version is always its first, and it keeps number 1 for good: the API names
  // versions by a number that never changes and never by id (ADR 0025), so there is no id to check
  // against and version 1 is always the one this event names.
  const { versionId } = event.data;
  const { mimeType } = document;
  await startAutomaticRead(ctx, { documentId, versionId, number: 1, mimeType, how: 'automatic' });
}

/**
 * On `version.created`, a new version uploaded or an older one restored: when PaperStack detected
 * it as a type OCR reads, writes it `waiting` and starts an automatic "Read text" run on it, keyed
 * by that version, under the same rules as a new document's (with Auto OCR off it writes the
 * version skipped instead, starting no run). A restore is read again like any new version,
 * whatever became of the version it came from: nothing is copied from it. Older versions' text
 * and OCR status stay as they are. Any other type, or a document already gone, ends quietly.
 *
 * The API names versions by number only (ADR 0025), so the version's number is the document's
 * current one as the event is handled: the event names the version that just became current. When
 * a newer one was added meanwhile and its event was handled first, that number is already OCR's
 * under the newer version's id, and this event ends quietly: its version is no longer current, so
 * nothing of it would be searched anyway.
 */
export async function startReadingVersion(
  event: PaperStackEvent<'version.created', 1>,
  ctx: HandlerContext,
): Promise<void> {
  const documentId = event.subject.id;
  const { versionId } = event.data;
  const document = await documentOrNothing(ctx, documentId);
  if (!document || !pageKindOf(document.mimeType)) return;
  const number = document.versionNumber;
  const row = await statusRowOf(ctx, documentId, number);
  if (row !== undefined && row.versionId !== versionId) return;
  const { mimeType } = document;
  await startAutomaticRead(ctx, { documentId, versionId, number, mimeType, how: 'automatic' });
}

function inputOf(input: JsonValue): RunRead {
  const { documentId, versionId, number, mimeType, how } = (input ?? {}) as Partial<
    Record<string, unknown>
  >;
  if (
    typeof documentId !== 'string' ||
    typeof versionId !== 'string' ||
    typeof number !== 'number' ||
    typeof mimeType !== 'string' ||
    (how !== 'automatic' && how !== 'asked')
  ) {
    throw new ItemFailed('The run was started without the version to read');
  }
  return { documentId, versionId, number, mimeType, how };
}

/** Item `item` as the number of the page it reads. */
function pageOf(item: string): number {
  const page = Number(item);
  if (!Number.isSafeInteger(page) || page < 1) throw new ItemFailed(`No page ${item} to read`);
  return page;
}

/** The API's path to version `read`. */
const pathOf = ({ documentId, number }: VersionRead) => ({
  id: documentId,
  number: String(number),
});

/** Rows of OCR's page words that are version `read`'s. */
const pagesOf = ({ documentId, number }: VersionRead) =>
  and(eq(pageTexts.documentId, documentId), eq(pageTexts.versionNumber, number));

/** Streams version `read`'s file into `folder` (never whole in memory); answers its path. */
async function download(ctx: HandlerContext, read: VersionRead, folder: string) {
  const answer = await ctx.api.versions.download({ path: pathOf(read) });
  const file = join(folder, 'version');
  await pipeline(
    // The page's own `ReadableStream` type (for the OCR section) and Node's differ in name only.
    Readable.fromWeb(answer.body as NodeReadableStream<Uint8Array>),
    createWriteStream(file, { flags: 'wx', mode: 0o600 }),
    { signal: ctx.signal },
  );
  return { file };
}

/** The pages of a version a listing step looked at. */
interface Listed extends PagesListed {
  /** The pages to read, as job items ("1" for page 1). */
  readonly items: string[];
}

/**
 * The pages of version `read` to read: none for a type OCR doesn't read. Only the first
 * {@link mostPages} pages are looked at, the "already has text" check included. An automatic read
 * leaves out a page that already has typed text; an asked-for one lists every page looked at.
 * Starts a newer read of the version: the words kept from an earlier one are dropped.
 */
async function listPages(ctx: HandlerContext, read: VersionRead): Promise<Listed> {
  const kind = pageKindOf(read.mimeType);
  if (!kind) return { items: [], pagesInFile: 0, pagesWithText: 0, pagesToRead: 0 };
  const listed = await inTryFolder(async (folder) => {
    const { file } = await download(ctx, read, folder);
    const pagesInFile = await kind.pageCount(file, ctx.signal);
    const lookedAt = Math.min(pagesInFile, mostPages);
    const items: string[] = [];
    for (let page = 1; page <= lookedAt; page++) {
      const leftAlone =
        read.how === 'automatic' && (await kind.hasText?.(file, page, ctx.signal)) === true;
      if (!leftAlone) items.push(String(page));
    }
    const pagesWithText = lookedAt - items.length;
    return { items, pagesInFile, pagesWithText, pagesToRead: items.length };
  });
  await ctx.db.delete(pageTexts).where(pagesOf(read));
  return listed;
}

/**
 * Keeps what the listing of `read` found on its row; when every page looked at already had text,
 * there is nothing to read and the row is `skipped`, "Already has text".
 */
async function keepListed(
  ctx: HandlerContext,
  read: RunRead,
  listed: Listed,
  options?: ListingKept,
): Promise<void> {
  if (listed.items.length === 0 && listed.pagesWithText > 0) {
    await markSkipped(ctx, read, 'has_text');
    return;
  }
  await markListed(ctx, read, listed, options);
}

/**
 * Page `page` of the file at `file`, of kind `kind`, drawn and read by `recognize` within
 * {@link readingTimeMs}: past it, throws {@link TookTooLong}.
 */
async function drawAndRecognize(
  ctx: HandlerContext,
  kind: PageKind,
  file: string,
  page: number,
  recognize: (picture: Uint8Array, signal: AbortSignal) => Promise<Recognized>,
) {
  const timeLimit = AbortSignal.timeout(readingTimeMs);
  const signal = AbortSignal.any([ctx.signal, timeLimit]);
  try {
    const picture = await kind.drawPage(file, page, signal);
    return await recognize(picture, signal);
  } catch (error) {
    if (!timeLimit.aborted || ctx.signal.aborted) throw error;
    throw new TookTooLong(
      `Drawing and reading page ${String(page)} took longer than ${String(readingTimeMs / 1000)} seconds`,
      { cause: error },
    );
  }
}

/** Every page of version `read` read so far, in page order, a blank line between pages. */
async function textSoFar(ctx: HandlerContext, read: VersionRead): Promise<string> {
  const pages = await ctx.db
    .select({ text: pageTexts.text })
    .from(pageTexts)
    .where(pagesOf(read))
    .orderBy(asc(pageTexts.page));
  return pages
    .map(({ text }) => text.trim())
    .filter((text) => text !== '')
    .join('\n\n');
}

/** What one page's read did: the languages it read in, and when the version's text was saved. */
interface PageRead {
  /** The Tesseract codes the page was read in, as the settings named them when the read started. */
  readonly languages: string[];
  /** When every page read so far was handed in: null when no page has words yet. */
  readonly textSavedAt: Date | null;
}

/**
 * Reads page `page` of version `read` in `languages` with the provider the settings name as the
 * read starts, keeps its words, and hands in every page read so far as the plugin's text for the
 * version. A language with no file throws {@link LanguageMissing} before anything is read.
 */
async function readPage(
  ctx: HandlerContext,
  read: VersionRead,
  page: number,
  languages: string[],
): Promise<PageRead> {
  const provider = pickProvider(ctx.settings.provider);
  const kind = pageKindOf(read.mimeType);
  if (!kind) throw new ItemFailed(`OCR doesn’t read ${read.mimeType} files`);
  await findLanguages(languages);
  const text = await inTryFolder(async (folder) => {
    const downloaded = await download(ctx, read, folder);
    const recognized = await drawAndRecognize(ctx, kind, downloaded.file, page, (picture, signal) =>
      provider.recognize(picture, { languages, signal }),
    );
    return recognized.text;
  });
  await ctx.db
    .insert(pageTexts)
    .values({ documentId: read.documentId, versionNumber: read.number, page, text })
    .onConflictDoUpdate({
      target: [
        pageTexts.organizationId,
        pageTexts.documentId,
        pageTexts.versionNumber,
        pageTexts.page,
      ],
      set: { text, readAt: sql`now()` },
    });
  if (text.trim() === '') {
    // Ids only, never the file's name (ADR 0130).
    const name = `version ${String(read.number)} of document ${read.documentId}`;
    ctx.log.info(
      page === 1
        ? `No words found in ${name}`
        : `No words found on page ${String(page)} of ${name}`,
    );
  }
  const handedIn = await textSoFar(ctx, read);
  if (handedIn === '') return { languages, textSavedAt: null };
  const saved = await ctx.api.versions.setPluginText({
    path: pathOf(read),
    body: { text: handedIn },
  });
  return { languages, textSavedAt: new Date(saved.savedAt) };
}

/** Errors trying again can't help: the item fails at once with their message. */
const hopeless = [UnreadableImage, ImageTooBig, MissingProgram, CantOpenPdf, LanguageMissing];

/**
 * Why a try failed, as its log line may say it (ids only): OCR's own failures in their own words, a
 * refusal by its status and code, anything else by its type alone, since its message may name a
 * file or hold the document's words.
 */
function failureOf(error: unknown): string {
  const refusal = refusalOf(error);
  if (refusal) return `the API refused it (${String(refusal.status)} ${refusal.code})`;
  if ([...hopeless, TookTooLong].some((kind) => error instanceof kind)) {
    return (error as Error).message;
  }
  return error instanceof Error ? `an unexpected ${error.name}` : 'an unexpected failure';
}

/** The `ItemFailed` that ends the item at once for `error`, when trying again can't help it. */
function hopelessAs(error: unknown): ItemFailed | undefined {
  const refusal = refusalOf(error);
  if (refusal?.code === 'insufficient_scope') return new ItemFailed(refusal.detail);
  if (hopeless.some((kind) => error instanceof kind))
    return new ItemFailed((error as Error).message);
  return undefined;
}

/**
 * Whether version `read` is still its document's current version, asked of the API: `gone` when
 * the document is (`404`, such as trashed or deleted for good).
 */
async function isCurrent(ctx: HandlerContext, read: VersionRead): Promise<boolean | 'gone'> {
  try {
    const { versionNumber } = await ctx.api.documents.get({ path: { id: read.documentId } });
    return versionNumber === read.number;
  } catch (error) {
    if (refusalOf(error)?.status === 404) return 'gone';
    throw hopelessAs(error) ?? error;
  }
}

/**
 * Does one item's reading, `read`, ending it as OCR ends any: a document or version gone (`404`,
 * on the hand-in too) ends it done, with nothing left to do; a broken image, one over 100
 * megapixels, a missing program or a missing scope fail it at once; anything else (a timeout, a
 * crash, the network) is thrown and tried again.
 */
async function readAsItem(read: () => Promise<unknown>): Promise<void> {
  try {
    await read();
  } catch (error) {
    if (refusalOf(error)?.status === 404) return;
    throw hopelessAs(error) ?? error;
  }
}

/** Whether `error` is a try going past its time limit. */
const timedOut = (error: unknown, ctx: HandlerContext) =>
  error instanceof TookTooLong || ctx.signal.aborted;

/** Why a page's read ended failed with `error`, as the fixed code the "OCR" section explains. */
function failedReasonOf(error: unknown, ctx: HandlerContext): FailedReason {
  if (error instanceof CantOpenPdf) return 'pdf_unopenable';
  if (error instanceof ImageTooBig) return 'page_too_big';
  if (error instanceof UnreadableImage) return 'file_unreadable';
  if (error instanceof LanguageMissing) return 'language_missing';
  if (timedOut(error, ctx)) return 'took_too_long';
  return 'went_wrong';
}

/**
 * Hands in an empty text for version `read`, which no page read so far has words in: the words an
 * earlier read handed in go, from search too (an empty text means "no words").
 */
async function clearText(ctx: HandlerContext, read: VersionRead): Promise<void> {
  await ctx.api.versions.setPluginText({ path: pathOf(read), body: { text: '' } });
}

/**
 * Keeps how page `page` of `read` ended; when it was the run's last page to end, writes the run's
 * end: `failed` with the first failed page's reason when no page could be read, else `done`.
 */
async function endPage(ctx: HandlerContext, read: RunRead, page: number, end: PageEnd) {
  const ended = await markPageEnded(ctx, read.versionId, page, end);
  if (ended !== undefined) await markEnded(ctx, read.versionId, ended);
}

/**
 * Reads page `page` of `read` as one try of its item, keeping the version's status row, and
 * answers whether the run's reading goes on (`read`) or is over (`stopped`). First it asks the API
 * whether the version is still its document's current one: when a newer version was added, it
 * reads nothing and the row is `skipped`, "A newer version was added" (each page left ends so, at
 * once; a page already being read finishes, and the words handed in stay on the version). Then
 * the row is `reading` as the try starts, and how the page ended when it does (the row then
 * `done` or `failed` once it was the run's last page). A `404`, on the check or the hand-in (the
 * document went to the trash or out of OCR's sight), leaves nothing to do: the row is `skipped`,
 * "The document was moved to the trash…", and every other version's row stays. When no page
 * read so far has words but an earlier read handed some in, they are cleared. Each page counts its
 * own tries: a try that fails leaves the row `waiting` again while the page has tries left, else
 * the page ends with its reason (skipped as too slow to read when its last try timed out, the
 * other pages carrying on) and the item with `ItemFailed`, so a row never stays "Reading…". The
 * raw error goes to the log only.
 */
async function readPageKeepingStatus(
  ctx: HandlerContext,
  read: RunRead,
  page: number,
): Promise<'read' | 'stopped'> {
  const current = await isCurrent(ctx, read);
  if (current === 'gone') {
    await markGone(ctx, read.versionId);
    return 'stopped';
  }
  if (!current) {
    await markSkipped(ctx, read, 'newer_version');
    return 'stopped';
  }
  const languages = languagesOf(ctx);
  const { tries, textSavedAt: earlier } = await markReading(ctx, read, page, languages);
  let done: PageRead & { textCleared?: boolean };
  try {
    done = await readPage(ctx, read, page, languages);
    if (done.textSavedAt === null && earlier !== null) {
      await clearText(ctx, read);
      done = { ...done, textCleared: true };
    }
  } catch (error) {
    if (refusalOf(error)?.status === 404) {
      await markGone(ctx, read.versionId);
      return 'stopped';
    }
    const failed = hopelessAs(error);
    ctx.log.warn(`Reading version ${read.versionId} failed: ${failureOf(error)}`);
    const next = afterFailedTry({
      tries,
      timedOut: timedOut(error, ctx),
      hopeless: failed !== undefined,
    });
    if (next === 'try_again') {
      await markWaitingAgain(ctx, read.versionId);
      throw error;
    }
    await endPage(ctx, read, page, {
      kind: 'failed',
      reason: failedReasonOf(error, ctx),
      ...(error instanceof LanguageMissing ? { missingLanguages: error.codes } : {}),
    });
    if (next === 'too_slow') {
      throw new ItemFailed(
        `Skipped page ${String(page)} as too slow to read: still over ${String(readingTimeMs / 1000)} seconds after ${String(triesInAll)} tries`,
      );
    }
    throw failed ?? new ItemFailed(`Gave up after ${String(triesInAll)} tries: ${String(error)}`);
  }
  await endPage(ctx, read, page, { kind: 'done', ...done });
  return 'read';
}

/**
 * Fails version `read` at once, before anything is downloaded, when a language the settings tick
 * has no file: its row `failed` as `language_missing`, naming them, and the run with `ItemFailed`.
 */
async function checkLanguages(ctx: HandlerContext, read: VersionToRead): Promise<void> {
  const languages = languagesOf(ctx);
  try {
    await findLanguages(languages);
  } catch (error) {
    if (!(error instanceof LanguageMissing)) throw error;
    await markLanguageMissing(ctx, read, languages, error.codes);
    throw new ItemFailed(error.message);
  }
}

/** Forgets the words OCR kept for document `documentId`'s pages: it was deleted for good. */
export async function forgetPages(ctx: HandlerContext, documentId: string): Promise<void> {
  await ctx.db.delete(pageTexts).where(eq(pageTexts.documentId, documentId));
}

/**
 * A page of version `read` as a "Read documents" item of its own: `<document>:<number>:<page>`.
 */
const pageItemOf = (read: VersionRead, page: string) =>
  `${read.documentId}:${String(read.number)}:${page}`;

/** The document, version number and page a "Read documents" page item names; none for a document. */
export function pageItemParts(item: string) {
  const [documentId, number, page] = item.split(':');
  if (documentId === undefined || number === undefined || page === undefined) return undefined;
  return { documentId, number: Number(number), page: pageOf(page) };
}

/**
 * Starts reading document `documentId`'s current version, when PaperStack detected it as a type
 * OCR reads (any other is left as it is, with no row), as a read a person asked for: an item of
 * "Read documents". It lists the version's pages as the "Read text" listing step does, in the
 * languages saved as it starts, keeping its status row (marked asked for), and adds one item per
 * page to its own run, right after it, so each page is read as one item with its own tries, as an
 * automatic read's pages are: no file, however long, has to fit in one item's time limit.
 */
export const readCurrentVersion = (ctx: JobContext, documentId: string): Promise<void> =>
  readAsItem(async () => {
    const document = await ctx.api.documents.get({ path: { id: documentId } });
    if (!pageKindOf(document.mimeType)) return;
    const number = document.versionNumber;
    const read: RunRead = {
      ...versionToRead(documentId, number, await statusRowOf(ctx, documentId, number)),
      mimeType: document.mimeType,
      how: 'asked',
    };
    const listed = await listedOrEnded(ctx, read);
    if (listed === undefined) return;
    await ctx.items.add(listed.items.map((page) => pageItemOf(read, page)));
    await keepListed(ctx, read, listed, { asked: true });
  });

/**
 * Reads page `page` of version `number` of document `documentId`, which an item of "Read
 * documents" listed, as one item, keeping the version's status row as a "Read text" page item
 * does. Nothing is left to read once the document is gone or its row was forgotten (it was
 * deleted for good).
 */
export const readListedPage = (
  ctx: HandlerContext,
  { documentId, number, page }: { documentId: string; number: number; page: number },
): Promise<void> =>
  readAsItem(async () => {
    const row = await statusRowOf(ctx, documentId, number);
    if (row === undefined) return;
    const document = await documentOrNothing(ctx, documentId);
    if (document === undefined) {
      await markGone(ctx, row.versionId);
      return;
    }
    const { versionId } = row;
    const read: RunRead = {
      documentId,
      versionId,
      number,
      mimeType: document.mimeType,
      how: 'asked',
    };
    await readPageKeepingStatus(ctx, read, page);
  });

/**
 * The pages of version `read` to read, after checking its ticked languages are installed (failing
 * it at once when one isn't): nothing once the document is gone (its row then `skipped`); a file
 * that can't be opened, or another error trying again can't help, fails it at once, its row
 * `failed` with the reason.
 */
async function listedOrEnded(ctx: HandlerContext, read: RunRead): Promise<Listed | undefined> {
  await checkLanguages(ctx, read);
  try {
    return await listPages(ctx, read);
  } catch (error) {
    if (refusalOf(error)?.status === 404) {
      await markGone(ctx, read.versionId);
      return undefined;
    }
    const failed = hopelessAs(error);
    if (failed !== undefined) {
      await markFailed(ctx, read, failedReasonOf(error, ctx));
      throw failed;
    }
    throw error;
  }
}

/**
 * The "Read text" job: its listing step lists the pages of the version its input names (none once
 * the document is gone) and keeps how many pages the file has and how many already had text in the
 * version's status row (`skipped`, "Already has text", when every page did); each item reads one
 * page, keeping the version's status. A file that can't be opened (such as a locked PDF), or a
 * ticked language with no file, fails the run at once, its row `failed`. An automatic run that
 * starts while Auto OCR is off lists nothing and leaves the version skipped, unless someone asked
 * for it meanwhile; one already listed reads on.
 */
export const readText: PluginJobCode = {
  async items(input, ctx) {
    const read = inputOf(input);
    if (await skippedAsItStarts(ctx, read)) return [];
    const listed = await listedOrEnded(ctx, read);
    if (listed === undefined) return [];
    await keepListed(ctx, read, listed);
    return listed.items;
  },
  async run(item, input, ctx) {
    await readPageKeepingStatus(ctx, inputOf(input), pageOf(item));
  },
};
