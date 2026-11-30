// The fixed words of an OCR status (ADR 0115), shared by the read job that writes them, the
// `status` call that answers them and the "OCR" section that shows them, so a new status or
// reason is added here once (the status list drives its type and its check).

/** Every OCR status the `status` call answers; a version's row holds any but `not_read`. */
const ocrStatusValues = ['not_read', 'waiting', 'reading', 'done', 'failed', 'skipped'] as const;

/** An OCR status, as the `status` call answers it. */
export type OcrStatusValue = (typeof ocrStatusValues)[number];

/** An OCR status as a version's row holds it: "Not read yet" is no row at all. */
export type RowStatus = Exclude<OcrStatusValue, 'not_read'>;

/** Whether `value` is an OCR status the `status` call answers. */
export const isOcrStatusValue = (value: unknown): value is OcrStatusValue =>
  (ocrStatusValues as readonly unknown[]).includes(value);

/**
 * Why a read failed. A page's read ends with one too: `page_too_big` (over 100 megapixels) and
 * `took_too_long` (still too slow after its last try) skip only that page.
 */
export type FailedReason =
  | 'file_unreadable'
  | 'pdf_unopenable'
  | 'page_too_big'
  | 'took_too_long'
  | 'language_missing'
  | 'went_wrong';

/**
 * Why a file was skipped (`newer_version`: a newer version was added while it was being read;
 * `document_gone`: the document went to the trash, or out of OCR's sight, while it was being read).
 */
export type SkippedReason =
  | 'has_text'
  | 'too_big'
  | 'too_many_pages'
  | 'not_supported'
  | 'auto_ocr_off'
  | 'newer_version'
  | 'document_gone';

/** Skips no "Run OCR" can help: the file is too big, has too many pages or isn't a kind OCR reads. */
const noRunSkips: ReadonlySet<FailedReason | SkippedReason | null> = new Set<SkippedReason>([
  'too_big',
  'too_many_pages',
  'not_supported',
]);

/** Whether a file skipped for `reason` (as a row keeps it) is one "Run OCR" can't help. */
export const isNoRunSkip = (reason: FailedReason | SkippedReason | null) => noRunSkips.has(reason);

/**
 * A note on a done read that didn't read every page: `first_pages` when the file has more pages
 * than OCR looks at, `some_pages` when some pages already had text or couldn't be read.
 */
export type NoteCode = 'first_pages' | 'some_pages';

/**
 * The name of each number a note's sentence can name: how many pages were `read` of the `total`;
 * for `first_pages`, how many pages were looked at (`lookedAt`) and the `most` ever looked at; and
 * why the others weren't read (`withText`, `tooBig`, `tooSlow`, `failed`).
 */
type NoteNumberName =
  'read' | 'total' | 'lookedAt' | 'most' | 'withText' | 'tooBig' | 'tooSlow' | 'failed';

/** The numbers a note's sentence names, as a row keeps them: one missing counts as 0. */
export type NoteNumbers = Readonly<Partial<Record<NoteNumberName, number>>>;
