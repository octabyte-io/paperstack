// The pages of a PDF, read with Poppler from the temp file OCR downloaded the version to: `pdfinfo`
// counts them and gives each page's size, `pdftotext` tells whether a page already has typed text,
// and `pdftoppm` draws a page as a grey PNG for the OCR provider. A PDF that can't be opened (broken,
// or locked by a password) fails at once: no password is ever tried.
import type { PageKind } from './pages.js';
import { type ProgramName, runFileProgram } from './programs.js';

/** A PDF Poppler can't open, broken or locked by a password: trying again can't help. */
export class CantOpenPdf extends Error {
  constructor() {
    super('Can’t open the PDF (broken or password-protected)');
    this.name = 'CantOpenPdf';
  }
}

/** Poppler's exit code for "couldn't open the PDF", which a wrong or missing password gives too. */
const openFailed = 1;

/** The most letters and digits a page's typed text holds while it still needs reading. */
const textLetters = 20;

/** The DPI a page is drawn at, unless that would make it too big. */
const drawDpi = 300;

/** The longest side a drawn page may have, in pixels. */
const longestSide = 3_500;

/** Points (Poppler's page sizes) in an inch. */
const pointsPerInch = 72;

/**
 * Runs Poppler's `name` with `args` then the PDF at `file` (a temp file OCR made), and answers its
 * output once it ends well. Throws {@link CantOpenPdf} when the PDF can't be opened; anything else
 * (a crash, `signal`) is thrown as it is, to be tried again.
 */
const poppler = (
  name: ProgramName,
  args: readonly string[],
  file: string,
  signal: AbortSignal,
  out: readonly string[] = [],
): Promise<Buffer> =>
  runFileProgram(name, [...args, file, ...out], signal, (exit) =>
    exit.code === openFailed
      ? new CantOpenPdf()
      : new Error(`${name} failed: ${exit.stderr.split('\n')[0] ?? 'it said nothing'}`),
  );

/** Page `page`'s range, as Poppler's `-f` (first) and `-l` (last) take it. */
const only = (page: number) => ['-f', String(page), '-l', String(page)];

/** How many pages the PDF at `file` has. */
async function pageCount(file: string, signal: AbortSignal): Promise<number> {
  const info = (await poppler('pdfinfo', [], file, signal)).toString('utf8');
  const pages = Number(/^Pages:\s*(\d+)\s*$/m.exec(info)?.[1]);
  if (!Number.isSafeInteger(pages)) throw new CantOpenPdf();
  return pages;
}

/** Whether `text` holds enough letters or digits (spaces and punctuation don't count). */
export const isEnoughText = (text: string) =>
  (text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= textLetters;

/** Whether page `page` of the PDF at `file` already has typed text enough to need no reading. */
async function hasText(file: string, page: number, signal: AbortSignal): Promise<boolean> {
  const text = await poppler('pdftotext', [...only(page), '-enc', 'UTF-8'], file, signal, ['-']);
  return isEnoughText(text.toString('utf8'));
}

/**
 * The DPI to draw a page of `width` by `height` points at: 300, lowered so its long side is at most
 * 3,500 pixels (Poppler rounds a side up, so the DPI is rounded down); a small page is never enlarged.
 */
export function dpiFor(width: number, height: number): number {
  const long = Math.max(width, height);
  if (!(long > 0)) return drawDpi;
  const fits = Math.floor(((longestSide * pointsPerInch) / long) * 100) / 100;
  return Math.min(drawDpi, fits);
}

/** Page `page`'s size in points, as `pdfinfo` gives it. */
async function pageSize(file: string, page: number, signal: AbortSignal) {
  const info = (await poppler('pdfinfo', only(page), file, signal)).toString('utf8');
  const size = /^Page\s+\d+\s+size:\s*([\d.]+)\s*x\s*([\d.]+)/m.exec(info);
  if (!size) throw new CantOpenPdf();
  return { width: Number(size[1]), height: Number(size[2]) };
}

/** Page `page` of the PDF at `file`, drawn grey as a PNG, its long side at most 3,500 pixels. */
async function drawPage(file: string, page: number, signal: AbortSignal): Promise<Uint8Array> {
  const { width, height } = await pageSize(file, page, signal);
  const dpi = String(dpiFor(width, height));
  // With no output name given, `pdftoppm` writes the one page to standard output.
  return poppler(
    'pdftoppm',
    [...only(page), '-r', dpi, '-gray', '-png', '-singlefile'],
    file,
    signal,
  );
}

/** A PDF: each page counted, checked for typed text and drawn by Poppler. */
export const pdfPages: PageKind = { pageCount, hasText, drawPage };
