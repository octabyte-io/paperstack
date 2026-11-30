// The thumbnail converter, run as a process of its own by `runInOwnProcess`: reads a file from
// stdin and its stored type from its one argument, and writes its thumbnail to stdout, or why it has
// none to stderr, exiting with 1. Plain JavaScript, so Node runs this same file in tests and once
// built.
import { Buffer } from 'node:buffer';
import process from 'node:process';
import sharp from 'sharp';
import { pdfFirstPage } from './pdf-page.js';
import { textPage } from './text-page.js';

/** The box every thumbnail fits inside, in pixels. */
const thumbnailSize = 200;

/** Images whose header claims more pixels than this are refused before decoding. */
const pixelLimit = 100_000_000;

/**
 * How a file of each stored type that is not an image becomes a picture to draw the thumbnail
 * from. Every other type the worker sends is an image already.
 * @type {Map<string, (file: Buffer) => Promise<Buffer>>}
 */
const pictureOf = new Map([
  ['application/pdf', (/** @type {Buffer} */ file) => pdfFirstPage(file, thumbnailSize)],
  ['text/plain', textPage],
  ['text/csv', textPage],
  ['text/markdown', textPage],
]);

/**
 * Draws the thumbnail of a picture (a JPG, PNG, WebP, GIF or TIFF, or a page drawn from another
 * type): its first page or frame, turned upright as its EXIF orientation says, transparent parts
 * filled with white, shrunk to fit inside 200 x 200 with its shape kept (never cropped, padded or
 * enlarged), as a WebP at quality 80. Refuses a picture whose header claims more than 100 million
 * pixels.
 * @param {Buffer} picture
 * @returns {Promise<Buffer>}
 */
function thumbnailOf(picture) {
  return sharp(picture, { pages: 1, page: 0, limitInputPixels: pixelLimit })
    .autoOrient()
    .flatten({ background: '#ffffff' })
    .resize(thumbnailSize, thumbnailSize, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
}

try {
  const mimeType = process.argv[2] ?? '';
  /** @type {Buffer[]} */
  const chunks = await process.stdin.toArray();
  const file = Buffer.concat(chunks);
  const toPicture = pictureOf.get(mimeType);
  process.stdout.write(await thumbnailOf(toPicture ? await toPicture(file) : file));
} catch (error) {
  process.stderr.write(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
