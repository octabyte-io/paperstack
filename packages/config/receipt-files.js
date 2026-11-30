// Sample images for the OCR plugin's tests: a till receipt, checked in as a JPG and a PNG (each about
// 600 pixels wide, printed "Starbucks" and "Total 7.40"; drawn words would depend on each computer's
// fonts), a German letter checked in as a JPG, and images made from the receipt or from nothing.
// Shared through test-files.js.
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

/**
 * The checked-in receipt as a JPG or a PNG, a few KB: "Starbucks", two items and "Total 7.40".
 * @param {'jpg' | 'png'} format
 * @returns {Promise<Buffer>}
 */
export function receiptPicture(format) {
  return readFile(join(import.meta.dirname, 'scan-pictures', `receipt.${format}`));
}

/** How many receipts a {@link receiptSheetJpg} row holds, and how big each is against the original. */
const sheetColumns = 7;
const sheetScale = 0.8;

/**
 * A sheet of receipts: the receipt shrunk to 480 x 387 pixels, 7 across and `rows` down (3,360 x
 * 3,483 for 9 rows, under the 3,500 pixels OCR shrinks a picture to). Its many words keep Tesseract
 * reading it for seconds, where the receipt alone takes a fraction of one.
 * @param {number} rows
 * @returns {Promise<Buffer>}
 */
export async function receiptSheetJpg(rows) {
  const picture = await receiptPicture('jpg');
  const original = await sharp(picture).metadata();
  const width = Math.round(original.width * sheetScale);
  const height = Math.round(original.height * sheetScale);
  const receipt = await sharp(picture).resize(width, height).toBuffer();
  const composite = Array.from({ length: sheetColumns * rows }, (_, at) => ({
    input: receipt,
    left: (at % sheetColumns) * width,
    top: Math.floor(at / sheetColumns) * height,
  }));
  return sharp({
    create: {
      width: width * sheetColumns,
      height: height * rows,
      channels: 3,
      background: '#ffffff',
    },
  })
    .composite(composite)
    .jpeg()
    .toBuffer();
}

/**
 * The checked-in German letter `brief.jpg`, about 900 pixels wide, printed in German with umlauts
 * and "ß": "Bitte nennen Sie uns die Größe der Tür".
 * @returns {Promise<Buffer>}
 */
export function germanLetterJpg() {
  return readFile(join(import.meta.dirname, 'scan-pictures', 'brief.jpg'));
}

/**
 * The receipt photographed sideways: its pixels stored turned a quarter anticlockwise, with an EXIF
 * orientation (6) telling viewers to turn it a quarter clockwise, upright again.
 * @returns {Promise<Buffer>}
 */
export async function sidewaysReceiptJpg() {
  return sharp(await receiptPicture('jpg'))
    .rotate(270)
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer();
}

/**
 * A broken JPG: a JPG's first bytes (its start and its JFIF header) followed by junk, so it is taken
 * for a JPG by its start but no program can read a picture from it.
 * @returns {Buffer}
 */
export function brokenJpg() {
  const start = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00,
  ]);
  return Buffer.concat([
    start,
    Buffer.from('This is not a picture, only junk after a JPG header.'),
  ]);
}

/**
 * A small JPG whose frame header claims 20,000 x 20,000 pixels (400 million). Only the header's
 * size is changed: the rest is a tiny real JPG's.
 * @returns {Promise<Buffer>}
 */
export async function hugeHeaderJpg() {
  const jpg = Buffer.from(
    await sharp({ create: { width: 10, height: 10, channels: 3, background: '#ff0000' } })
      .jpeg()
      .toBuffer(),
  );
  // The frame header (0xFFC0) holds its length (2 bytes) and precision (1), then height and width.
  const frame = jpg.indexOf(Buffer.from([0xff, 0xc0]));
  if (frame < 0) throw new Error('The sample JPG has no frame header');
  jpg.writeUInt16BE(20_000, frame + 5);
  jpg.writeUInt16BE(20_000, frame + 7);
  return jpg;
}
