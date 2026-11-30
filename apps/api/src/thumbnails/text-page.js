// A text file's first lines drawn as plain text on a small white page, for the thumbnail of a TXT,
// CSV or Markdown file. Plain JavaScript, run inside the thumbnail converter's process.
import { fileURLToPath } from 'node:url';
import { TextDecoder } from 'node:util';
import sharp from 'sharp';

/** The one font text is drawn in, bundled with the api image (the api itself never uses it). */
const fontFile = fileURLToPath(import.meta.resolve('dejavu-fonts-ttf/ttf/DejaVuSansMono.ttf'));

/** A portrait page in A4 shape that fits the 200 x 200 thumbnail box, in pixels. */
const page = { width: 141, height: 200 };

/** The white space around the text, in pixels. */
const margin = 8;

/** More lines than this never fit on the page, so the rest are not drawn. */
const lineLimit = 40;

/** Characters past this on one line never fit on the page either. */
const lineLength = 200;

/**
 * The first lines of a text file, as plain text ready for Pango: unknown bytes become a
 * replacement mark, tabs become spaces, other control characters are dropped, and the characters
 * Pango reads as markup are escaped, so Markdown and CSV show as they are written.
 * @param {Buffer} file
 * @returns {string}
 */
function firstLines(file) {
  return new TextDecoder('utf-8')
    .decode(file)
    .split(/\r\n|\r|\n/)
    .slice(0, lineLimit)
    .map((line) =>
      line
        .slice(0, lineLength)
        .replaceAll('\t', '    ')
        // eslint-disable-next-line no-control-regex -- control characters are what is dropped
        .replaceAll(/[\u0000-\u001f\u007f]/g, ''),
    )
    .join('\n')
    .trimEnd()
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * Draws the first lines of a text file in dark grey on a white portrait page of 141 x 200 pixels,
 * as a PNG: plain text only (no Markdown formatting, no table layout), long lines wrapped, and
 * whatever doesn't fit on the page left off. A file with nothing to show gives a blank page.
 * @param {Buffer} file the start of the file
 * @returns {Promise<Buffer>}
 */
export async function textPage(file) {
  const blank = sharp({ create: { ...page, channels: 3, background: '#ffffff' } });
  const lines = firstLines(file);
  if (lines.trim() === '') return blank.png().toBuffer();

  const box = { width: page.width - 2 * margin, height: page.height - 2 * margin };
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="#1f1f1f">${lines}</span>`,
      font: 'DejaVu Sans Mono 6',
      fontfile: fontFile,
      width: box.width,
      dpi: 72,
      rgba: true,
      wrap: 'word-char',
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  const text = await sharp(data)
    .extract({
      left: 0,
      top: 0,
      width: Math.min(info.width, box.width),
      height: Math.min(info.height, box.height),
    })
    .toBuffer();
  return blank
    .composite([{ input: text, left: margin, top: margin }])
    .png()
    .toBuffer();
}
