// Reading a TIFF's pages (a fax, or a copier's multi-page scan) with libvips' programs, by the name
// of the temp file OCR downloaded it to: `vipsheader` counts its pages and reads one page's header,
// and `vips` takes that page out, stretches a fax page back to its right shape and turns it upright
// by its rotation tag. The page then goes through the same preparation as a photo. A page whose
// header claims over 100 megapixels is refused from that header, before anything decodes it.
import { dirname, join } from 'node:path';

import { ImageTooBig, mostPixels } from './image-header.js';
import { longestSide, prepareImage } from './prepare-image.js';
import { type ProgramName, runFileProgram } from './programs.js';
import { UnreadableImage } from './unreadable-image.js';

/** What a libvips program printed, once it ended well; throws when it couldn't read the TIFF. */
async function run(name: ProgramName, args: string[], signal: AbortSignal): Promise<string> {
  const printed = await runFileProgram(name, args, signal, (exit) => {
    // libvips warns about odd tags on standard error before the line that says what went wrong.
    const said = exit.stderr.split('\n').findLast((line) => line.trim() !== '') ?? 'nothing';
    return new UnreadableImage(`The file can’t be read as a TIFF: ${name} said ${said}`);
  });
  return printed.toString();
}

/** Page `page` (from 1) of the TIFF at `file`, as libvips names it (it counts pages from 0). */
const pageIn = (file: string, page: number) => `${file}[page=${String(page - 1)}]`;

/** How many pages the TIFF at `file` has. */
export async function tiffPageCount(file: string, signal: AbortSignal): Promise<number> {
  const count = Number((await run('vipsheader', ['-f', 'n-pages', file], signal)).trim());
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new UnreadableImage('The file can’t be read as a TIFF: it has no pages');
  }
  return count;
}

/** A TIFF page's size in pixels and its resolutions across and down, as its header gives them. */
interface PageHeader {
  readonly width: number;
  readonly height: number;
  readonly xres: number;
  readonly yres: number;
}

/** The header of page `page` of the TIFF at `file`, read without decoding the page. */
async function pageHeader(file: string, page: number, signal: AbortSignal): Promise<PageHeader> {
  const printed = await run('vipsheader', ['-a', pageIn(file, page)], signal);
  // One "name: value" line for each of the page's fields.
  const fields = new Map(
    printed.split('\n').map((line) => {
      const at = line.indexOf(': ');
      return [line.slice(0, at), Number(line.slice(at + 2))] as const;
    }),
  );
  const field = (name: string) => fields.get(name) ?? Number.NaN;
  const header = {
    width: field('width'),
    height: field('height'),
    xres: field('xres'),
    yres: field('yres'),
  };
  if (!(header.width >= 1 && header.height >= 1)) {
    throw new UnreadableImage('The file can’t be read as a TIFF: a page has no size');
  }
  return header;
}

/**
 * How much to scale a page across and down: a page whose resolutions differ (a fax in normal mode
 * is 204 x 98 DPI, so squashed to about half its height) has its lower-resolution side stretched
 * to its right shape, and the whole page is shrunk so its long side is at most 3,500 pixels.
 */
function scalesOf({ width, height, xres, yres }: PageHeader) {
  let across = 1;
  let down = 1;
  // Resolutions within 1% of each other are the same: a rounding, not a squashed page.
  if (xres > 0 && yres > 0 && Math.abs(xres - yres) > 0.01 * Math.max(xres, yres)) {
    if (xres > yres) down = xres / yres;
    else across = yres / xres;
  }
  const fit = Math.min(1, longestSide / Math.max(width * across, height * down));
  return { across: across * fit, down: down * fit };
}

/**
 * Page `page` (from 1) of the TIFF at `file` (a temp file OCR made, in a folder of its own), drawn
 * as a PNG ready to read. Its header is read first, so a page over 100 megapixels is refused
 * ({@link ImageTooBig}) before it is decoded. Throws {@link UnreadableImage} when libvips can't read
 * it; a crash or `signal` is thrown as is.
 */
export async function drawTiffPage(
  file: string,
  page: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const header = await pageHeader(file, page, signal);
  if (header.width * header.height > mostPixels) throw new ImageTooBig(header);
  const { across, down } = scalesOf(header);
  const folder = dirname(file);
  // Stretched and shrunk first, on the page's pixels as stored (which the resolutions describe),
  // then turned upright by its rotation tag, which the stretch keeps.
  const stretched = join(folder, `page-${String(page)}.v`);
  const upright = join(folder, `page-${String(page)}.png`);
  await run(
    'vips',
    ['resize', pageIn(file, page), stretched, String(across), '--vscale', String(down)],
    signal,
  );
  await run('vips', ['autorot', stretched, upright], signal);
  return prepareImage(upright, signal);
}
