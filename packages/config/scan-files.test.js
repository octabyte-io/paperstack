import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  contractScanPdf,
  faxTiff,
  giantPagePdf,
  invoicePdf,
  invoicePhotoJpg,
  invoiceScanPdf,
  mixedPdf,
  orderTiff,
  pagesPdf,
  scanPicture,
  tooBigTiff,
  withHugeTiffPage,
} from './test-files.js';

// These tests read the sample files with the real programs the OCR plugin runs: Poppler's
// `pdftotext`, `pdfinfo` and `pdftoppm`, libvips' `vipsheader` and `vips`, and `tesseract` (run on
// one thread, so a busy computer doesn't slow it to a crawl).

/** @type {string} */
let folder;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'scan-files-'));
});
afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

let fileCount = 0;

/**
 * Writes `file` to a temp file named with `extension` and runs `program` on it: `{file}` in `args`
 * is the file's path.
 * @param {string} program
 * @param {string[]} args
 * @param {Buffer} file
 * @param {string} extension
 * @returns {Promise<string>} what the program printed
 */
async function runOn(program, args, file, extension) {
  fileCount += 1;
  const path = join(folder, `${String(fileCount)}.${extension}`);
  await writeFile(path, file);
  const { stdout } = await promisify(execFile)(
    program,
    args.map((arg) => arg.replace('{file}', path)),
    { maxBuffer: 16 * 1024 * 1024 },
  );
  return stdout;
}

/**
 * The text Poppler finds on each page of `pdf`, without spaces.
 * @param {Buffer} pdf
 * @returns {Promise<string[]>}
 */
async function pageTexts(pdf) {
  const text = await runOn('pdftotext', ['-layout', '{file}', '-'], pdf, 'pdf');
  // Poppler ends every page with a form feed.
  return text
    .split('\f')
    .slice(0, -1)
    .map((page) => page.replace(/\s/g, ''));
}

/**
 * How many pages `pdfinfo` counts in `pdf`.
 * @param {Buffer} pdf
 * @returns {Promise<number>}
 */
async function pdfPageCount(pdf) {
  const info = await runOn('pdfinfo', ['{file}'], pdf, 'pdf');
  return Number(/^Pages:\s+(\d+)$/m.exec(info)?.[1]);
}

/**
 * One header field of one page (counting from 1) of `tiff`, as `vipsheader` reports it.
 * @param {Buffer} tiff
 * @param {number} page
 * @param {string} field
 * @returns {Promise<string>}
 */
async function tiffField(tiff, page, field) {
  const header = await runOn(
    'vipsheader',
    ['-f', field, `{file}[page=${String(page - 1)}]`],
    tiff,
    'tiff',
  );
  return header.trim();
}

/**
 * How many pixels one page (counting from 1) of `tiff` claims in its header.
 * @param {Buffer} tiff
 * @param {number} page
 * @returns {Promise<number>}
 */
async function tiffPixels(tiff, page) {
  const width = Number(await tiffField(tiff, page, 'width'));
  return width * Number(await tiffField(tiff, page, 'height'));
}

/**
 * The words tesseract reads in a picture file at `path`, on one line.
 * @param {string} path
 * @returns {Promise<string>}
 */
async function wordsIn(path) {
  const { stdout } = await promisify(execFile)('tesseract', [path, 'stdout'], {
    env: { ...process.env, OMP_THREAD_LIMIT: '1' },
  });
  return stdout.replace(/\s+/g, ' ').trim();
}

/**
 * The words tesseract reads on one page (counting from 1) of `pdf`, drawn by Poppler at 300 DPI.
 * @param {Buffer} pdf
 * @param {number} page
 * @returns {Promise<string>}
 */
async function pdfPageWords(pdf, page) {
  const out = join(folder, `page-${String((fileCount += 1))}`);
  const number = String(page);
  await runOn(
    'pdftoppm',
    ['-r', '300', '-gray', '-png', '-singlefile', '-f', number, '-l', number, '{file}', out],
    pdf,
    'pdf',
  );
  return wordsIn(`${out}.png`);
}

/**
 * The words tesseract reads on one fax page (counting from 1) of `tiff`, once vips has stretched it
 * back from 204 x 98 DPI to its right shape.
 * @param {Buffer} tiff
 * @param {number} page
 * @returns {Promise<string>}
 */
async function faxPageWords(tiff, page) {
  const out = join(folder, `fax-${String((fileCount += 1))}.png`);
  const vscale = String(204 / 98);
  await runOn(
    'vips',
    ['resize', `{file}[page=${String(page - 1)}]`, out, '1', '--vscale', vscale],
    tiff,
    'tiff',
  );
  return wordsIn(out);
}

const slow = { timeout: 120_000 };

/** The words on the INV-2041 invoice, photographed, scanned or typed, on one line. */
const invoiceWords = [
  'Northwind Supplies',
  'Invoice INV-2041',
  'Customer: Acme Corporation',
  'Invoice date: 2026-09-20',
  'Due date: 2026-10-20',
  'Total: 4,250.00',
].join(' ');

describe('scanPicture', () => {
  it.each([
    ['harrowgate', 'Client: Harrowgate Holdings'],
    ['bristol', 'Delivery to Bristol'],
    ['glasgow', 'Delivery to Glasgow'],
    ['order', 'Order 4471'],
  ])('is a picture of a few KB whose words tesseract reads: %s', slow, async (name, words) => {
    const picture = await scanPicture(/** @type {import('./test-files.js').ScanWords} */ (name));
    const path = join(folder, `${name}.png`);
    await writeFile(path, picture);

    expect(picture.length).toBeLessThan(8 * 1024);
    expect(await wordsIn(path)).toBe(words);
  });
});

describe('pagesPdf', () => {
  it('puts typed and scanned pages together in the order given', slow, async () => {
    const pdf = await pagesPdf([
      { scanned: 'blank' },
      { typed: 'Typed cover letter' },
      { scanned: 'order' },
    ]);

    expect(await pdfPageCount(pdf)).toBe(3);
    expect(await pageTexts(pdf)).toEqual(['', 'Typedcoverletter', '']);
  });

  it('gives a scanned page no text layer, its words only in its picture', slow, async () => {
    const pdf = await pagesPdf([{ scanned: 'harrowgate' }]);

    expect(pdf.toString('latin1')).not.toContain('BT ');
    expect(pdf.toString('latin1')).toContain('/Subtype /Image');
    expect(await pageTexts(pdf)).toEqual(['']);
  });
});

describe('faxTiff', () => {
  it('makes a 1-bit TIFF page for each picture, at 204 x 98 DPI', slow, async () => {
    const tiff = await faxTiff(['blank', 'order', 'blank']);

    expect(await tiffField(tiff, 1, 'n-pages')).toBe('3');
    for (const page of [1, 2, 3]) {
      expect(await tiffField(tiff, page, 'bits-per-sample')).toBe('1');
      // vips gives resolutions in pixels per millimetre.
      expect(Number(await tiffField(tiff, page, 'xres')) * 25.4).toBeCloseTo(204, 0);
      expect(Number(await tiffField(tiff, page, 'yres')) * 25.4).toBeCloseTo(98, 0);
    }
  });

  it(
    'squashes a postcard page to fewer pixels down than across, as a fax in normal mode does',
    slow,
    async () => {
      const tiff = await faxTiff(['order']);
      const width = Number(await tiffField(tiff, 1, 'width'));
      const height = Number(await tiffField(tiff, 1, 'height'));

      // A postcard at 300 DPI is 1748 x 1240 pixels.
      expect(width).toBeCloseTo((1748 * 204) / 300, -1);
      expect(height).toBeCloseTo((1240 * 98) / 300, -1);
    },
  );
});

describe('withHugeTiffPage', () => {
  it(
    'makes one page claim over 100 megapixels, leaving the others as they were',
    slow,
    async () => {
      const tiff = withHugeTiffPage(await faxTiff(['blank', 'blank', 'blank']), 2);

      expect(await tiffPixels(tiff, 2)).toBeGreaterThan(100_000_000);
      expect(await tiffPixels(tiff, 1)).toBeLessThan(1_000_000);
      expect(await tiffPixels(tiff, 3)).toBeLessThan(1_000_000);
    },
  );
});

describe('giantPagePdf', () => {
  it('has one page about 5 metres wide, with no text', slow, async () => {
    const pdf = giantPagePdf();
    const info = await runOn('pdfinfo', ['{file}'], pdf, 'pdf');
    const widthPoints = Number(/^Page size:\s+([\d.]+) x/m.exec(info)?.[1]);

    // A point is 1/72 inch.
    expect((widthPoints / 72) * 0.0254).toBeCloseTo(5, 1);
    expect(await pageTexts(pdf)).toEqual(['']);
  });
});

describe('the named scan samples', () => {
  it(
    'scans Contract-scan v1 as 5 pages: Bristol on page 2, Harrowgate on page 4',
    slow,
    async () => {
      const pdf = await contractScanPdf(1);

      expect(await pdfPageCount(pdf)).toBe(5);
      expect(await pageTexts(pdf)).toEqual(['', '', '', '', '']);
      expect(await pdfPageWords(pdf, 2)).toBe('Delivery to Bristol');
      expect(await pdfPageWords(pdf, 4)).toBe('Client: Harrowgate Holdings');
      for (const page of [1, 3, 5]) expect(await pdfPageWords(pdf, page)).toBe('');
    },
  );

  it('scans Contract-scan v2 the same, but with Glasgow on page 2', slow, async () => {
    const pdf = await contractScanPdf(2);

    expect(await pdfPageCount(pdf)).toBe(5);
    expect(await pdfPageWords(pdf, 2)).toBe('Delivery to Glasgow');
    expect(await pdfPageWords(pdf, 4)).toBe('Client: Harrowgate Holdings');
  });

  it(
    'faxes Order.tiff as 3 pages, "Order 4471" readable on page 2 once stretched',
    slow,
    async () => {
      const tiff = await orderTiff();

      expect(await tiffField(tiff, 1, 'n-pages')).toBe('3');
      expect(await tiffField(tiff, 2, 'bits-per-sample')).toBe('1');
      expect(await faxPageWords(tiff, 2)).toBe('Order 4471');
      expect(await faxPageWords(tiff, 1)).toBe('');
      expect(await faxPageWords(tiff, 3)).toBe('');
    },
  );

  it('types the mixed PDF cover and scans "Harrowgate" behind it', slow, async () => {
    const pdf = await mixedPdf();

    expect(await pdfPageCount(pdf)).toBe(2);
    const [cover, contract] = await pageTexts(pdf);
    expect(cover).not.toBe('');
    expect(contract).toBe('');
    expect(await pdfPageWords(pdf, 2)).toBe('Client: Harrowgate Holdings');
  });

  it('photographs the INV-2041 invoice as a JPG whose words tesseract reads', slow, async () => {
    const photo = await invoicePhotoJpg();
    const path = join(folder, 'invoice.jpg');
    await writeFile(path, photo);

    expect([...photo.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(await wordsIn(path)).toBe(invoiceWords);
  });

  it(
    'scans the INV-2041 invoice as one page with no file text, its words only in its picture',
    slow,
    async () => {
      const pdf = await invoiceScanPdf();

      expect(await pdfPageCount(pdf)).toBe(1);
      expect(await pageTexts(pdf)).toEqual(['']);
      expect(await pdfPageWords(pdf, 1)).toBe(invoiceWords);
    },
  );

  it('types the text invoice with the same words as the scanned one', async () => {
    expect(await pageTexts(invoicePdf())).toEqual([invoiceWords.replace(/\s/g, '')]);
  });

  it('makes page 2 of the too-big TIFF claim over 100 megapixels, of 3 pages', slow, async () => {
    const tiff = await tooBigTiff();

    expect(await tiffField(tiff, 1, 'n-pages')).toBe('3');
    expect(await tiffPixels(tiff, 1)).toBeLessThan(1_000_000);
    expect(await tiffPixels(tiff, 2)).toBeGreaterThan(100_000_000);
    expect(await tiffPixels(tiff, 3)).toBeLessThan(1_000_000);
  });
});
