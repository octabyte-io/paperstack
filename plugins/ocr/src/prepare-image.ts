// Getting an image ready to read: libvips' `vipsthumbnail` turns it upright by its EXIF orientation,
// shrinks it so its long side is at most 3,500 pixels (never enlarging it) and writes it as a PNG.
// The cap keeps a 12 MP phone photo quick to read within the plugin's memory; it belongs here, not
// to the OCR provider.
import { open } from 'node:fs/promises';

import { readImageHeader } from './image-header.js';
import { programPath, runProgram } from './programs.js';
import { UnreadableImage } from './unreadable-image.js';

/** The longest side a prepared image may have, in pixels. */
export const longestSide = 3_500;

/** How much of the file's start is read for its header: far more than a JPG's or PNG's header. */
const headerBytes = 1024 * 1024;

/** The first {@link headerBytes} of the file at `path` (all of it when it is shorter). */
async function startOf(path: string): Promise<Uint8Array> {
  const file = await open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(headerBytes), 0, headerBytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/**
 * The JPG or PNG at `image` (a file OCR made) prepared for reading, as a PNG; the file is streamed
 * to `vipsthumbnail`, never read whole into memory. Its header is checked first, so a broken file or
 * one over 100 megapixels is refused before anything decodes it. Throws {@link UnreadableImage}
 * when `vipsthumbnail` can't read it; a crash or `signal` is thrown as is.
 */
export async function prepareImage(image: string, signal: AbortSignal): Promise<Uint8Array> {
  readImageHeader(await startOf(image));
  const vipsthumbnail = await programPath('vipsthumbnail');
  // `stdin` and `.png` are vipsthumbnail's words for "read standard input" and "write a PNG to
  // standard output"; `>` shrinks only.
  const size = `--size=${String(longestSide)}x${String(longestSide)}>`;
  const exit = await runProgram(
    vipsthumbnail,
    ['stdin', size, '-o', '.png'],
    { file: image },
    signal,
  );
  if (exit.code === 0 && exit.stdout.length > 0) return exit.stdout;
  if (exit.code === null) {
    throw new Error(`vipsthumbnail stopped with ${String(exit.signal)} while preparing the image`);
  }
  throw new UnreadableImage(
    `The file can’t be read as an image: vipsthumbnail said ${exit.stderr.split('\n')[0] ?? 'nothing'}`,
  );
}
