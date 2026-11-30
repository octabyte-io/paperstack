// Shared test helpers: api tests, browser tests and the smoke script all upload "a PDF", "a
// program" and the sample pictures made here.
import { Buffer } from 'node:buffer';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';

export {
  openSheetFile,
  openSlidesFile,
  openTextFile,
  openTextFileWithManyEntries,
  sheetFile,
  sheetFileDeclaringHugeSize,
  slidesFile,
  wordFile,
  wordFileDeclaringHugeSize,
  wordFileWithManyEntries,
  wordFileWithRevisions,
} from './office-files.js';
export { emailFile, htmlEmailFile, htmlFile } from './mail-files.js';
export {
  brokenJpg,
  hugeHeaderJpg,
  receiptPicture,
  receiptSheetJpg,
  sidewaysReceiptJpg,
} from './receipt-files.js';
export { germanLetterJpg } from './receipt-files.js';

const pdfStart = Buffer.from('%PDF-1.7\n', 'latin1');

/**
 * A file that starts like a real PDF (so an upload typed by its first bytes takes it as one), padded
 * with random bytes to exactly `sizeBytes`, so two of them are never the same file.
 * @param {number} sizeBytes
 * @returns {Buffer}
 */
export function realPdf(sizeBytes) {
  if (sizeBytes < pdfStart.length) {
    throw new Error(
      `A real PDF needs at least ${String(pdfStart.length)} bytes, not ${String(sizeBytes)}.`,
    );
  }
  return Buffer.concat([pdfStart, randomBytes(sizeBytes - pdfStart.length)]);
}

/**
 * The key a PDF password and salt make for AES-256 encryption (the PDF 2.0 standard security
 * handler, revision 6, algorithm 2.B): rounds of SHA-256, -384 or -512 over AES-128 output.
 * @param {Buffer} password
 * @param {Buffer} salt
 * @param {Buffer} userKey the 48-byte user key for the owner password, else empty
 * @returns {Buffer}
 */
function passwordHash(password, salt, userKey) {
  let key = createHash('sha256')
    .update(Buffer.concat([password, salt, userKey]))
    .digest();
  for (let round = 1; ; round++) {
    const block = Buffer.concat([password, key, userKey]);
    const cipher = createCipheriv('aes-128-cbc', key.subarray(0, 16), key.subarray(16, 32));
    cipher.setAutoPadding(false);
    const out = Buffer.concat([
      cipher.update(Buffer.concat(Array(64).fill(block))),
      cipher.final(),
    ]);
    const pick = out.subarray(0, 16).reduce((sum, byte) => sum + byte, 0) % 3;
    key = createHash(['sha256', 'sha384', 'sha512'][pick] ?? 'sha256')
      .update(out)
      .digest();
    if (round >= 64 && (out.at(-1) ?? 0) <= round - 32) return key.subarray(0, 32);
  }
}

/**
 * `data` encrypted with AES-256 by `key`: in CBC mode with a random IV written before it (padded),
 * or with no IV and no padding, as a PDF stores its wrapped file key.
 * @param {Buffer} key
 * @param {Buffer} data
 * @param {'stream' | 'key'} kind
 * @returns {Buffer}
 */
function aes256(key, data, kind) {
  const iv = kind === 'stream' ? randomBytes(16) : Buffer.alloc(16);
  const cipher = createCipheriv('aes-256-cbc', key, iv).setAutoPadding(kind === 'stream');
  const out = Buffer.concat([cipher.update(data), cipher.final()]);
  return kind === 'stream' ? Buffer.concat([iv, out]) : out;
}

/**
 * How a PDF is locked with AES-256: a random file key, and the encryption dictionary that holds it
 * wrapped by the user password (needed to open the file; empty opens it without one) and by the
 * owner password, with the permission flags `permissions`.
 * @typedef {{ fileKey: Buffer, dictionary: string }} PdfLock
 * @param {{ user: string, owner: string, permissions: number }} passwords
 * @returns {PdfLock}
 */
function pdfLock({ user, owner, permissions }) {
  const fileKey = randomBytes(32);
  const none = Buffer.alloc(0);
  const userPassword = Buffer.from(user, 'utf8');
  const ownerPassword = Buffer.from(owner, 'utf8');
  // The salts: 8 random bytes each.
  const userCheck = randomBytes(8);
  const userWrap = randomBytes(8);
  const ownerCheck = randomBytes(8);
  const ownerWrap = randomBytes(8);
  const u = Buffer.concat([passwordHash(userPassword, userCheck, none), userCheck, userWrap]);
  const ue = aes256(passwordHash(userPassword, userWrap, none), fileKey, 'key');
  const o = Buffer.concat([passwordHash(ownerPassword, ownerCheck, u), ownerCheck, ownerWrap]);
  const oe = aes256(passwordHash(ownerPassword, ownerWrap, u), fileKey, 'key');
  const flags = Buffer.alloc(16);
  flags.writeInt32LE(permissions, 0);
  flags.writeInt32LE(-1, 4);
  flags.write('Tadb', 8, 'latin1');
  randomBytes(4).copy(flags, 12);
  const perms = createCipheriv('aes-256-ecb', fileKey, null).setAutoPadding(false).update(flags);
  /** @param {Buffer} bytes */
  const hex = (bytes) => `<${bytes.toString('hex')}>`;
  const filter = '/CF << /StdCF << /AuthEvent /DocOpen /CFM /AESV3 /Length 32 >> >>';
  return {
    fileKey,
    dictionary: `<< /Filter /Standard /V 5 /R 6 /Length 256 ${filter} /StmF /StdCF /StrF /StdCF /O ${hex(o)} /U ${hex(u)} /OE ${hex(oe)} /UE ${hex(ue)} /P ${String(permissions)} /Perms ${hex(perms)} >>`,
  };
}

/**
 * One PDF page: its drawing commands, its size in points (A4 when not given), and a greyscale
 * picture it can draw as `/Picture`, its pixels compressed with deflate.
 * @typedef {{
 *   drawing: string,
 *   size?: [number, number],
 *   picture?: { width: number, height: number, pixels: Buffer },
 * }} PdfPageDrawing
 */

/**
 * A real PDF, written as text: each page drawn by its PDF drawing commands in `pages` (a string is
 * an A4 page), with Helvetica as font `F1`. With `lock`, its page drawings and pictures are
 * encrypted.
 * @param {(string | PdfPageDrawing)[]} pages
 * @param {PdfLock} [lock]
 * @returns {Buffer}
 */
function writePdf(pages, lock) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '', // the page list, written once the pages are numbered
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  /** @param {Buffer} plain */
  const sealed = (plain) => (lock ? aes256(lock.fileKey, plain, 'stream') : plain);
  /** @type {string[]} */
  const kids = [];
  for (const page of pages) {
    const {
      drawing,
      size = [595, 842],
      picture,
    } = typeof page === 'string' ? { drawing: page } : page;
    const pageNumber = objects.length + 1;
    kids.push(`${String(pageNumber)} 0 R`);
    const pictures = picture ? ` /XObject << /Picture ${String(pageNumber + 2)} 0 R >>` : '';
    const stream = sealed(Buffer.from(drawing, 'latin1'));
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.join(' ')}] /Resources << /Font << /F1 3 0 R >>${pictures} >> /Contents ${String(pageNumber + 1)} 0 R >>`,
      `<< /Length ${String(stream.length)} >>\nstream\n${stream.toString('latin1')}\nendstream`,
    );
    if (picture) {
      const pixels = sealed(picture.pixels);
      objects.push(
        `<< /Type /XObject /Subtype /Image /Width ${String(picture.width)} /Height ${String(picture.height)} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${String(pixels.length)} >>\nstream\n${pixels.toString('latin1')}\nendstream`,
      );
    }
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${String(pages.length)} >>`;
  if (lock) objects.push(lock.dictionary);
  // Built in parts and joined once: a PDF of hundreds of pages would be slow to grow as one string.
  /** @type {string[]} */
  const parts = [pdfStart.toString('latin1')];
  let length = parts[0]?.length ?? 0;
  /** @type {number[]} */
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(length);
    const part = `${String(index + 1)} 0 obj\n${object}\nendobj\n`;
    parts.push(part);
    length += part.length;
  });
  const tableStart = length;
  const size = String(objects.length + 1);
  let text = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
  const id = randomBytes(16).toString('hex');
  const encrypt = lock ? ` /Encrypt ${String(objects.length)} 0 R /ID [<${id}> <${id}>]` : '';
  text += `trailer\n<< /Size ${size} /Root 1 0 R${encrypt} >>\n`;
  text += `startxref\n${String(tableStart)}\n%%EOF\n`;
  parts.push(text);
  return Buffer.from(parts.join(''), 'latin1');
}

/**
 * PDF drawing commands that write `lines` one under the other at the top of a page, in Helvetica.
 * A line is a PDF string: `\256` in one is the "ﬁ" ligature.
 * @param {string[]} lines
 * @returns {string}
 */
function pdfLines(lines) {
  return `BT /F1 18 Tf 72 760 Td 24 TL ${lines.map((line) => `(${line}) '`).join(' ')} ET`;
}

/**
 * A tiny real PDF of two A4 pages, written as text: page 1 all red, page 2 all blue, so a test can
 * tell from its picture which page a thumbnail shows. Unlike {@link realPdf}, a PDF reader can draw it.
 * @returns {Buffer}
 */
export function twoPagePdf() {
  return writePdf(['1 0 0 rg 0 0 595 842 re f', '0 0 1 rg 0 0 595 842 re f']);
}

/**
 * A one-page text PDF of `lines`, padded to exactly `sizeBytes` with a comment in its page drawing:
 * a PDF reader draws it, and the same lines and size always give the same bytes. The User guide's
 * sample documents (`pnpm guide-shots`), whose list shows the same sizes on every run.
 * @param {string[]} lines
 * @param {number} sizeBytes
 * @returns {Buffer}
 */
export function letterPdf(lines, sizeBytes) {
  /** @param {number} padding */
  const padded = (padding) => writePdf([`${pdfLines(lines)}\n%${'x'.repeat(padding)}`]);
  let padding = 0;
  // The stream's /Length grows by a digit or two with the padding, so it may take a few goes.
  for (let tries = 0; tries < 4 && padding >= 0; tries += 1) {
    const pdf = padded(padding);
    if (pdf.length === sizeBytes) return pdf;
    padding += sizeBytes - pdf.length;
  }
  throw new Error(`A letter PDF of these lines can't be exactly ${String(sizeBytes)} bytes.`);
}

// Sample PDFs for file text tests: each hides marker words that are not in its file name.

/**
 * A text PDF of two pages: "Quarterly report" on page 1, "harbourmaster" only on page 2. Each page
 * has typed text of over 20 letters and digits, so OCR finds it already has text.
 * @returns {Buffer}
 */
export function textPdf() {
  return writePdf([
    pdfLines(['Quarterly report for the year 2026']),
    pdfLines(['Signed by the harbourmaster']),
  ]);
}

/**
 * A one-page text PDF invoice named nowhere in a file name, the invoice the AI demos read:
 * "Northwind Supplies", "Invoice INV-2041", "Customer: Acme Corporation", "Invoice date:
 * 2026-09-20", "Due date: 2026-10-20" and "Total: 4,250.00". Its photo and scan
 * ({@link invoicePhotoJpg}, {@link invoiceScanPdf}) hold the same words.
 * @returns {Buffer}
 */
export function invoicePdf() {
  return writePdf([
    pdfLines([
      'Northwind Supplies',
      'Invoice INV-2041',
      'Customer: Acme Corporation',
      'Invoice date: 2026-09-20',
      'Due date: 2026-10-20',
      'Total: 4,250.00',
    ]),
  ]);
}

/**
 * What AI's fake AI server (`plugins/ai/testing/fake-ai-server.ts`) is set to answer for the
 * INV-2041 invoice ({@link invoicePdf}, its photo and its scan) in AI's real-stack tests, smoke
 * step and browser demos, as a real model would: no field values, so it still fits the answer
 * asked for once the organization has fields.
 */
export const invoiceAnswer = Object.freeze({
  title: 'Invoice INV-2041 from Northwind Supplies',
  description:
    'Northwind Supplies invoice INV-2041 to Acme Corporation for 4,250.00, due 2026-10-20.',
  tags: Object.freeze([]),
  fields: Object.freeze([]),
});

/**
 * {@link invoiceAnswer} with tags, for an organization that has the tags "invoice" and "acme":
 * one as it is, one in another spelling, and a new one.
 */
export const invoiceTagsAnswer = Object.freeze({
  ...invoiceAnswer,
  tags: Object.freeze(['invoice', 'Acme', 'Q3-2026']),
});

/**
 * The full answer of the invoice example (an uploaded invoice fills itself in), for
 * an organization that has the tags "invoice" and "acme" and the fields Customer, Invoice Number
 * (text), Invoice Date, Due Date (date) and Total (number): {@link invoiceAnswer}, the tags
 * "invoice", "acme" and the new "Q3-2026", and the invoice's value for each of the five fields,
 * the Total as a number field takes it.
 */
export const invoiceFullAnswer = Object.freeze({
  ...invoiceAnswer,
  tags: Object.freeze(['invoice', 'acme', 'Q3-2026']),
  fields: Object.freeze(
    [
      ['Customer', 'Acme Corporation'],
      ['Invoice Number', 'INV-2041'],
      ['Invoice Date', '2026-09-20'],
      ['Due Date', '2026-10-20'],
      ['Total', '4250.00'],
    ].map(([field, value]) => Object.freeze({ field, values: Object.freeze([value]) })),
  ),
});

/** The fake AI server's address as the worker reaches it inside the smoke project's network. */
export const smokeFakeAiAddress = 'http://fake-ai:8080/v1';

/**
 * A "scanned" PDF: one page holding only a drawn grey shape, no text at all.
 * @returns {Buffer}
 */
export function scannedPdf() {
  return writePdf(['0.5 g 72 72 450 600 re f']);
}

/**
 * A PDF locked with the user password "secret" (AES-256), so it opens only with it; its page says
 * "lighthouse".
 * @returns {Buffer}
 */
export function lockedPdf() {
  const lock = pdfLock({ user: 'secret', owner: 'keeper', permissions: -4 });
  return writePdf([pdfLines(['Secret lighthouse'])], lock);
}

/**
 * A "permissions only" PDF (AES-256): it opens without a password, and only its owner password
 * "keeper" lifts its limits, one of which forbids copying text. Its page says "windmill".
 * @returns {Buffer}
 */
export function permissionsOnlyPdf() {
  // Permission bit 5 (16) is copying text.
  const lock = pdfLock({ user: '', owner: 'keeper', permissions: -4 & ~16 });
  return writePdf([pdfLines(['Permitted windmill'])], lock);
}

/**
 * A PDF that needs tidying: "termination" split over two lines with a hyphen, and "file" written
 * with the "ﬁ" ligature.
 * @returns {Buffer}
 */
export function untidyPdf() {
  return writePdf([pdfLines(['The termi-', 'nation clause of this \\256le'])]);
}

// Sample scans for OCR and AI tests, built from five checked-in pictures of printed words (each a
// postcard, 1748 x 1240 pixels at 300 DPI, black and white): words drawn here would depend on each
// computer's fonts.

/**
 * Which words a checked-in picture holds: "Client: Harrowgate Holdings", "Delivery to Bristol",
 * "Delivery to Glasgow", "Order 4471", or the INV-2041 invoice's six lines (see {@link invoicePdf}).
 * @typedef {'harrowgate' | 'bristol' | 'glasgow' | 'order' | 'invoice'} ScanWords
 */

/** A picture's size: a postcard at 300 DPI. */
const scanWidth = 1748;
const scanHeight = 1240;
const scanDpi = 300;

/**
 * The checked-in PNG picture of `words`, a few KB.
 * @param {ScanWords} words
 * @returns {Promise<Buffer>}
 */
export function scanPicture(words) {
  return readFile(join(import.meta.dirname, 'scan-pictures', `${words}.png`));
}

/**
 * The picture of `words`, or a blank white one, as a PNG of the postcard size.
 * @param {ScanWords | 'blank'} words
 * @returns {Promise<Buffer>}
 */
function scanOrBlank(words) {
  return words === 'blank' ? solidPng(scanWidth, scanHeight, '#ffffff') : scanPicture(words);
}

/** @type {Map<ScanWords | 'blank', Promise<PdfPageDrawing>>} */
const scannedPages = new Map();

/**
 * A "scanned" PDF page: the picture of `words` (or a blank one) filling a postcard-sized page, with
 * no text layer. Each is made once, so a PDF of many pages is quick to build.
 * @param {ScanWords | 'blank'} words
 * @returns {Promise<PdfPageDrawing>}
 */
function scannedPage(words) {
  let page = scannedPages.get(words);
  if (!page) {
    page = (async () => {
      const pixels = await sharp(await scanOrBlank(words))
        .greyscale()
        .raw()
        .toBuffer();
      // The page is the picture's size at its DPI, in points (1/72 inch).
      const width = Number(((scanWidth * 72) / scanDpi).toFixed(2));
      const height = Number(((scanHeight * 72) / scanDpi).toFixed(2));
      return {
        drawing: `q ${String(width)} 0 0 ${String(height)} 0 0 cm /Picture Do Q`,
        size: [width, height],
        picture: { width: scanWidth, height: scanHeight, pixels: deflateSync(pixels) },
      };
    })();
    scannedPages.set(words, page);
  }
  return page;
}

/**
 * One page of {@link pagesPdf}: a typed A4 page of one line of text, or a scanned page.
 * @typedef {{ typed: string } | { scanned: ScanWords | 'blank' }} SamplePdfPage
 */

/**
 * A PDF of typed and scanned pages in the order given. A typed page has `typed` as real text; a
 * scanned page holds only the picture of its words (or a blank one), with no text layer.
 * @param {SamplePdfPage[]} pages
 * @returns {Promise<Buffer>}
 */
export async function pagesPdf(pages) {
  const drawings = await Promise.all(
    pages.map(async (page) =>
      'typed' in page ? pdfLines([page.typed]) : scannedPage(page.scanned),
    ),
  );
  return writePdf(drawings);
}

/**
 * Contract-scan.pdf: 5 scanned pages, "Delivery to Bristol" on page 2 in version 1 and "Delivery to
 * Glasgow" in version 2, "Client: Harrowgate Holdings" on page 4, the rest blank.
 * @param {1 | 2} version
 * @returns {Promise<Buffer>}
 */
export function contractScanPdf(version) {
  /** @type {(ScanWords | 'blank')[]} */
  const scans = ['blank', version === 1 ? 'bristol' : 'glasgow', 'blank', 'harrowgate', 'blank'];
  return pagesPdf(scans.map((scanned) => ({ scanned })));
}

/**
 * A mixed PDF: a typed cover letter, then a scanned page saying "Client: Harrowgate Holdings".
 * @returns {Promise<Buffer>}
 */
export function mixedPdf() {
  return pagesPdf([{ typed: 'Cover letter for the signed contract' }, { scanned: 'harrowgate' }]);
}

/**
 * A phone photo of the INV-2041 invoice as a JPG: the checked-in picture, with no file text, so
 * only OCR finds its words.
 * @returns {Promise<Buffer>}
 */
export async function invoicePhotoJpg() {
  return sharp(await scanPicture('invoice'))
    .jpeg()
    .toBuffer();
}

/**
 * The INV-2041 invoice scanned: one page holding only its picture, with no text layer.
 * @returns {Promise<Buffer>}
 */
export function invoiceScanPdf() {
  return pagesPdf([{ scanned: 'invoice' }]);
}

/**
 * A PDF of one page that claims to be about 5 metres wide (14,173 points) and A4 tall, drawn with
 * only a grey shape, no text.
 * @returns {Buffer}
 */
export function giantPagePdf() {
  return writePdf([{ drawing: '0.5 g 72 72 14000 700 re f', size: [14_173, 842] }]);
}

/**
 * A zip holding one plain text file, `a.txt`, stored without compression: neither an Office nor an
 * OpenDocument file by its first bytes.
 * @returns {Buffer}
 */
export function plainZip() {
  return Buffer.from(
    'UEsDBBQAAAAAAAAAIQB6em/tAwAAAAMAAAAFAAAAYS50eHRoaQpQSwECFAMUAAAAAAAAACEAenpv7QMAAAADAAAA' +
      'BQAAAAAAAAAAAAAAgAEAAAAAYS50eHRQSwUGAAAAAAEAAQAzAAAAJgAAAAAA',
    'base64',
  );
}

const programStart = Buffer.from('MZ', 'latin1');

/**
 * A file that starts like a Windows program (so an upload typed by its first bytes takes it as one,
 * whatever its name says), padded to exactly `sizeBytes`.
 * @param {number} sizeBytes
 * @returns {Buffer}
 */
export function realProgram(sizeBytes) {
  if (sizeBytes < programStart.length) {
    throw new Error(
      `A real program needs at least ${String(programStart.length)} bytes, not ${String(sizeBytes)}.`,
    );
  }
  return Buffer.concat([programStart, Buffer.alloc(sizeBytes - programStart.length, 0x90)]);
}

// Sample pictures for thumbnail tests, drawn here so no binary file is checked in. Each is made of
// solid colours, so a test can tell from a few pixels which part of it a thumbnail shows.

/**
 * A solid PNG of one colour, such as "#ff0000": the other samples are built from it.
 * @param {number} width
 * @param {number} height
 * @param {string} colour
 * @returns {Promise<Buffer>}
 */
export function solidPng(width, height, colour) {
  return sharp({ create: { width, height, channels: 3, background: colour } })
    .png()
    .toBuffer();
}

/**
 * A solid JPG of one colour, such as "#ff0000".
 * @param {number} width
 * @param {number} height
 * @param {string} colour
 * @returns {Promise<Buffer>}
 */
export async function solidJpg(width, height, colour) {
  return sharp(await solidPng(width, height, colour))
    .jpeg()
    .toBuffer();
}

/**
 * A solid WebP of one colour, such as "#ff0000".
 * @param {number} width
 * @param {number} height
 * @param {string} colour
 * @returns {Promise<Buffer>}
 */
export async function solidWebp(width, height, colour) {
  return sharp(await solidPng(width, height, colour))
    .webp()
    .toBuffer();
}

/**
 * A JPG photo taken sideways: stored 300 x 200 pixels, blue with a red square in its stored top-left
 * corner, and an EXIF orientation telling viewers to turn it a quarter clockwise. Shown upright it
 * is 200 x 300 with the red square in the top-right corner.
 * @returns {Promise<Buffer>}
 */
export async function sidewaysJpg() {
  return sharp({ create: { width: 300, height: 200, channels: 3, background: '#0000ff' } })
    .composite([{ input: await solidPng(60, 60, '#ff0000'), left: 0, top: 0 }])
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
}

/**
 * A 120 x 80 PNG that is fully transparent: small enough to never be enlarged.
 * @returns {Promise<Buffer>}
 */
export function transparentPng() {
  return sharp({
    create: { width: 120, height: 80, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .png()
    .toBuffer();
}

/**
 * Two 300 x 150 frames, red then blue, joined into one animated picture.
 * @returns {Promise<import('sharp').Sharp>}
 */
async function twoFrames() {
  const frames = [await solidPng(300, 150, '#ff0000'), await solidPng(300, 150, '#0000ff')];
  return sharp(frames, { join: { animated: true } });
}

/**
 * An animated 300 x 150 GIF of two frames: red, then blue.
 * @returns {Promise<Buffer>}
 */
export async function twoFrameGif() {
  return (await twoFrames()).gif().toBuffer();
}

/**
 * An animated 300 x 150 WebP of two frames: red, then blue.
 * @returns {Promise<Buffer>}
 */
export async function twoFrameWebp() {
  return (await twoFrames()).webp().toBuffer();
}

/**
 * A TIFF of two 400 x 800 pages: green, then blue.
 * @returns {Promise<Buffer>}
 */
export async function twoPageTiff() {
  const pages = [await solidPng(400, 800, '#00ff00'), await solidPng(400, 800, '#0000ff')];
  return sharp(pages, { join: { animated: true } })
    .tiff()
    .toBuffer();
}

/**
 * A multi-page TIFF as a fax in normal mode sends it: a black and white (1 bit) page for each
 * picture of `pages` (or blank page), at 204 x 98 DPI, so each page is squashed to about half its
 * height.
 * @param {(ScanWords | 'blank')[]} pages
 * @returns {Promise<Buffer>}
 */
export async function faxTiff(pages) {
  const width = Math.round((scanWidth * 204) / scanDpi);
  const height = Math.round((scanHeight * 98) / scanDpi);
  const squashed = await Promise.all(
    pages.map(async (words) =>
      sharp(await scanOrBlank(words))
        .resize(width, height, { fit: 'fill' })
        .png()
        .toBuffer(),
    ),
  );
  return (
    (squashed.length === 1 ? sharp(squashed[0]) : sharp(squashed, { join: { animated: true } }))
      .toColourspace('b-w')
      // vips takes resolutions in pixels per millimetre.
      .tiff({
        bitdepth: 1,
        compression: 'ccittfax4',
        xres: 204 / 25.4,
        yres: 98 / 25.4,
        resolutionUnit: 'inch',
      })
      .toBuffer()
  );
}

/**
 * Order.tiff: a 3-page fax, "Order 4471" on page 2, the rest blank.
 * @returns {Promise<Buffer>}
 */
export function orderTiff() {
  return faxTiff(['blank', 'order', 'blank']);
}

/**
 * A copy of `tiff` whose page `pageNumber` (counting from 1) claims 20,000 x 20,000 pixels (400
 * million) in its header; its picture data and the other pages are left as they are.
 * @param {Buffer} tiff
 * @param {number} pageNumber
 * @returns {Buffer}
 */
export function withHugeTiffPage(tiff, pageNumber) {
  const out = Buffer.from(tiff);
  const little = out.toString('latin1', 0, 2) === 'II';
  /** @param {number} at */
  const u16 = (at) => (little ? out.readUInt16LE(at) : out.readUInt16BE(at));
  /** @param {number} at */
  const u32 = (at) => (little ? out.readUInt32LE(at) : out.readUInt32BE(at));
  // Each page has a directory: its count of 12-byte entries, the entries, then the next one's offset.
  let directory = u32(4);
  for (let page = 1; page < pageNumber && directory !== 0; page++) {
    directory = u32(directory + 2 + u16(directory) * 12);
  }
  if (directory === 0) throw new Error(`The TIFF has no page ${String(pageNumber)}.`);
  const end = directory + 2 + u16(directory) * 12;
  for (let entry = directory + 2; entry < end; entry += 12) {
    // Tags 256 and 257 are the width and height; type 3 is a 16-bit number, else 32-bit.
    if (u16(entry) !== 256 && u16(entry) !== 257) continue;
    const short = u16(entry + 2) === 3;
    if (short && little) out.writeUInt16LE(20_000, entry + 8);
    else if (short) out.writeUInt16BE(20_000, entry + 8);
    else if (little) out.writeUInt32LE(20_000, entry + 8);
    else out.writeUInt32BE(20_000, entry + 8);
  }
  return out;
}

/**
 * A 3-page fax TIFF ("Client: Harrowgate Holdings", blank, "Order 4471") whose page 2 claims over
 * 100 megapixels in its header.
 * @returns {Promise<Buffer>}
 */
export async function tooBigTiff() {
  return withHugeTiffPage(await faxTiff(['harrowgate', 'blank', 'order']), 2);
}

/**
 * A one-page TIFF scanned sideways: the picture of "Order 4471" stored turned a quarter
 * anticlockwise, with a rotation tag (orientation 6) telling viewers to turn it a quarter
 * clockwise, upright again.
 * @returns {Promise<Buffer>}
 */
export async function sidewaysOrderTiff() {
  return sharp(await scanPicture('order'))
    .rotate(270)
    .withMetadata({ orientation: 6 })
    .tiff()
    .toBuffer();
}

/**
 * One PNG chunk: its length, type, data and checksum.
 * @param {string} type
 * @param {Buffer} data
 * @returns {Buffer}
 */
function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * A small PNG whose header claims 20,000 x 20,000 pixels (400 million, over the thumbnail pixel
 * limit). Only the header is changed: the picture data is a tiny real PNG's.
 * @returns {Promise<Buffer>}
 */
export async function hugeHeaderPng() {
  const png = await solidPng(10, 10, '#ff0000');
  // The header's data comes after the signature (8 bytes) and the chunk's length and type (8).
  const header = Buffer.from(png.subarray(16, 29));
  header.writeUInt32BE(20_000, 0);
  header.writeUInt32BE(20_000, 4);
  // Then come the header's checksum (4 bytes) and the rest of the chunks, kept as they are.
  return Buffer.concat([pngSignature, pngChunk('IHDR', header), png.subarray(33)]);
}

/** Each pass of an interlaced (Adam7) PNG: its first column and row, then its steps across and down. */
const adam7Passes = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

/**
 * A 9,000 x 11,000 PNG, fully transparent, under 4 MB: under the thumbnail pixel limit, but
 * interlaced with 16 bits per channel, so decoding it holds about 760 MB at once (over the
 * thumbnail memory cap). Written byte by byte, so making it never takes that memory.
 * @returns {Buffer}
 */
export function memoryHungryPng() {
  const width = 9_000;
  const height = 11_000;
  const bytesPerPixel = 8;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 16; // bits per channel
  header[9] = 6; // red, green, blue and alpha
  header[12] = 1; // interlaced
  let rawBytes = 0;
  for (const [left = 0, top = 0, across = 1, down = 1] of adam7Passes) {
    const passWidth = Math.ceil((width - left) / across);
    const passHeight = Math.ceil((height - top) / down);
    // Each row starts with its filter byte.
    rawBytes += passHeight * (1 + passWidth * bytesPerPixel);
  }
  // All zeros (no filter, transparent black): zeroed memory that is only read costs next to nothing.
  const data = deflateSync(Buffer.alloc(rawBytes), { level: 1 });
  return Buffer.concat([
    pngSignature,
    pngChunk('IHDR', header),
    pngChunk('IDAT', data),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Sample text files for thumbnail tests: a few short lines each, so their picture has text at the
// top of the page and white below.

/** @type {Record<'txt' | 'csv' | 'md', string>} */
const textSamples = {
  txt: 'Shopping list for the weekend\nMilk, bread and eggs\nCall the plumber on Monday\n',
  csv: 'date,shop,amount\n2026-01-05,Bakery,4.20\n2026-01-06,Market,18.75\n',
  md: '# Meeting notes\n\n- Budget agreed\n- Next meeting in **March**\n',
};

/**
 * A short TXT, CSV or Markdown file of a few lines.
 * @param {'txt' | 'csv' | 'md'} kind
 * @returns {Buffer}
 */
export function textFile(kind) {
  return Buffer.from(textSamples[kind], 'utf8');
}

/**
 * A short UTF-8 TXT with accented letters, two bytes each in UTF-8, so a test can tell it was read
 * as UTF-8 (and not, say, Latin-1).
 * @returns {Buffer}
 */
export function accentedText() {
  return Buffer.from('Café crème for Zoë and José\nÜber façade, señor\n', 'utf8');
}

/**
 * A plain text file of exactly `sizeBytes`: the short TXT sample, then line after line of filler.
 * @param {number} sizeBytes
 * @returns {Buffer}
 */
export function largeTextFile(sizeBytes) {
  const start = textFile('txt');
  if (sizeBytes < start.length) {
    throw new Error(
      `A large text file needs at least ${String(start.length)} bytes, not ${String(sizeBytes)}.`,
    );
  }
  const filler = Buffer.alloc(sizeBytes - start.length, 'more filler text on another line\n');
  return Buffer.concat([start, filler]);
}

// Sample text files for file text tests: each hides marker words that are not in its file name.

/**
 * A TXT saved in the old Windows encoding (Windows-1252): "Café" and "Müller" written with one
 * byte per accented letter, so it is not valid UTF-8.
 * @returns {Buffer}
 */
export function windowsText() {
  return Buffer.from('Order from the Café on Main Street\nSigned by Jürgen Müller\n', 'latin1');
}

/**
 * A CSV whose cells are quoted, one of them holding the separator: a header row (Company, City),
 * then rows for Acme and Globex.
 * @returns {Buffer}
 */
export function quotedCsv() {
  return Buffer.from('Company,City\n"Acme, Inc.",München\n"Globex ""East""",Springfield\n', 'utf8');
}

/**
 * A TXT that needs tidying: "termination" split over two lines with a hyphen, "file" written with
 * the "ﬁ" ligature, a control character inside "invoice" and a long run of spaces.
 * @returns {Buffer}
 */
export function untidyText() {
  return Buffer.from('The termi-\nnation clause of this ﬁle\nNo in\u0007voice    here\n', 'utf8');
}

/**
 * A TXT of `count` different 8-letter words (aaaaaaaa, aaaaaaab, …), one space after each.
 * @param {number} count
 * @returns {Buffer}
 */
export function manyWordsText(count) {
  const words = [];
  for (let n = 0; n < count; n++) {
    let word = '';
    for (let rest = n, place = 0; place < 8; place++, rest = Math.floor(rest / 26)) {
      word = String.fromCharCode(97 + (rest % 26)) + word;
    }
    words.push(word);
  }
  return Buffer.from(`${words.join(' ')} `, 'utf8');
}

// Sample Compound Files: bare containers, and old Word DOC files.
export {
  brokenWordDocFile,
  compoundFile,
  installerClassId,
  wordDocFile,
} from './compound-files.js';
