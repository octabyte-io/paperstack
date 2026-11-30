// OCR's own small reader of a JPG's or PNG's header: the picture's format and size, read from its
// first bytes before any program decodes it, so an image too big to read is refused at once and
// only a real JPG or PNG ever reaches `vipsthumbnail`.
import { UnreadableImage } from './unreadable-image.js';

/** The most pixels an image may have to be read: 100 megapixels. */
export const mostPixels = 100_000_000;

/** An image OCR may read, as its header gives it. */
export interface ImageHeader {
  readonly format: 'jpeg' | 'png';
  readonly width: number;
  readonly height: number;
}

/** An image whose header says it has more than {@link mostPixels}: trying again can't help. */
export class ImageTooBig extends Error {
  constructor(header: { readonly width: number; readonly height: number }) {
    super(
      `The image is ${String(header.width)} x ${String(header.height)} pixels, over the 100 megapixels OCR reads`,
    );
    this.name = 'ImageTooBig';
  }
}

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (bytes: Uint8Array, start: readonly number[]) =>
  start.every((byte, at) => bytes[at] === byte);

/** A PNG's size, from its first chunk, which must be its header (`IHDR`). */
function pngHeader(bytes: Uint8Array): ImageHeader | undefined {
  if (bytes.length < 24) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = String.fromCharCode(...bytes.subarray(12, 16));
  if (type !== 'IHDR') return undefined;
  return { format: 'png', width: view.getUint32(16), height: view.getUint32(20) };
}

/** The JPG markers that start a frame header, which holds the picture's size. */
const frameMarkers = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

/**
 * A JPG's size, from its first frame header: its segments are stepped over by their lengths (so a
 * small picture inside its EXIF data is never taken for it), up to the first frame header.
 */
function jpegHeader(bytes: Uint8Array): ImageHeader | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return undefined;
    const marker = bytes[at + 1] ?? 0;
    // Fill bytes before a marker, and markers that carry no length.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    const length = view.getUint16(at + 2);
    if (frameMarkers.has(marker)) {
      if (length < 7 || at + 9 > bytes.length) return undefined;
      return { format: 'jpeg', height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    // The picture's data starts, or the file ends, before any frame header.
    if (marker === 0xda || marker === 0xd9 || length < 2) return undefined;
    at += 2 + length;
  }
  return undefined;
}

/**
 * The format and size of the JPG or PNG `bytes` hold. Throws {@link UnreadableImage} when they
 * are neither or their header is broken, and {@link ImageTooBig} past 100 megapixels.
 */
export function readImageHeader(bytes: Uint8Array): ImageHeader {
  let header: ImageHeader | undefined;
  if (startsWith(bytes, pngSignature)) header = pngHeader(bytes);
  else if (startsWith(bytes, [0xff, 0xd8, 0xff])) header = jpegHeader(bytes);
  if (!header || header.width === 0 || header.height === 0) {
    throw new UnreadableImage('The file can’t be read as an image: it isn’t a whole JPG or PNG');
  }
  if (header.width * header.height > mostPixels) throw new ImageTooBig(header);
  return header;
}
