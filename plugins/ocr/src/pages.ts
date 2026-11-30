// The file kinds OCR reads, by the type PaperStack detected from the file's first bytes (never its
// name), and for each how its pages are counted and how one page is drawn as a picture ready for
// the OCR provider. A JPG or PNG is one page; a TIFF or a PDF has as many as it holds.
import { pdfPages } from './pdf-pages.js';
import { prepareImage } from './prepare-image.js';
import { drawTiffPage, tiffPageCount } from './tiff-pages.js';
import { UnreadableImage } from './unreadable-image.js';

/**
 * The most pages of a file OCR looks at: pages past it are never looked at, the "already has text"
 * check included, so a longer file is read in part. Fixed, with no setting.
 */
export const mostPages = 500;

/** How OCR reads the pages of one file kind, from a file it downloaded. */
export interface PageKind {
  /** How many pages the file at `file` has. */
  pageCount(file: string, signal: AbortSignal): Promise<number>;
  /**
   * Whether page `page` (from 1) of the file at `file` already has typed text, so an automatic read
   * leaves it alone; a kind with no text layer (a picture) has no such check.
   */
  hasText?(file: string, page: number, signal: AbortSignal): Promise<boolean>;
  /** Page `page` (from 1) of the file at `file`, drawn as a PNG ready to read. */
  drawPage(file: string, page: number, signal: AbortSignal): Promise<Uint8Array>;
}

/** A picture: one page, the picture itself, turned upright and shrunk. */
const picture: PageKind = {
  pageCount: () => Promise.resolve(1),
  async drawPage(file, page, signal) {
    if (page !== 1) throw new UnreadableImage(`An image has one page, so no page ${String(page)}`);
    return prepareImage(file, signal);
  },
};

/** A TIFF: every page it holds, each read like a photo (a fax page stretched to its shape). */
const tiff: PageKind = { pageCount: tiffPageCount, drawPage: drawTiffPage };

const pageKinds = new Map<string, PageKind>([
  ['image/jpeg', picture],
  ['image/png', picture],
  ['application/pdf', pdfPages],
  ['image/tiff', tiff],
]);

/** The file types OCR reads. */
export const readTypes: ReadonlySet<string> = new Set(pageKinds.keys());

/** How to read the pages of a file of type `mimeType`; undefined for a type OCR doesn't read. */
export const pageKindOf = (mimeType: string): PageKind | undefined => pageKinds.get(mimeType);
