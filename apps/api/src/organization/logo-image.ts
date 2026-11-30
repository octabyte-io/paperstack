import sharp from 'sharp';
import { validationFailed } from '../api-pattern/validation.js';

/** The formats a logo may be uploaded in, as sharp names them once it has decoded the file. */
const acceptedFormats = new Set(['png', 'jpeg', 'webp', 'gif', 'svg']);

/** The most input pixels a logo may have, so a small file can't unpack into a huge image. */
const maxInputPixels = 40_000_000;

/** A stored logo fits inside this many pixels each way. */
const maxSide = 512;

const refused = (message: string) => validationFailed([{ field: 'file', message }]);

const notAnImage = () =>
  refused("Couldn't read this file as an image. Use a PNG, JPEG, WebP, GIF or SVG file.");

/**
 * Turns an uploaded logo into a safe PNG: the real type comes from decoding the file (never its name
 * or announced type), shrunk to fit inside 512×512 and never enlarged, transparency kept, metadata
 * dropped, an SVG rendered to pixels and only an animated GIF's first frame kept. Anything that
 * isn't a PNG, JPEG, WebP, GIF or SVG, can't be decoded cleanly or has over 40 million pixels is
 * refused with `400 validation_failed` on `file`.
 */
export async function toSafeLogo(upload: Buffer): Promise<Buffer> {
  // Only the first frame or page is read; any decoder warning (a cut-off file) is an error.
  const image = sharp(upload, { failOn: 'warning', limitInputPixels: maxInputPixels, pages: 1 });
  const { format } = await image.metadata().catch(() => {
    throw notAnImage();
  });
  if (!acceptedFormats.has(format)) throw notAnImage();
  return image
    .autoOrient()
    .resize(maxSide, maxSide, { fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer()
    .catch((error: unknown) => {
      throw String(error).includes('pixel limit')
        ? refused('This image has too many pixels. Use one of at most 40 million pixels.')
        : notAnImage();
    });
}
