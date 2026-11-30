// Page 1 of a PDF as a picture, drawn by Poppler's `pdftoppm`: a separate GPL program run as a
// process of its own (MuPDF and Ghostscript are AGPL, so they are not used). Plain JavaScript, run
// inside the thumbnail converter's process, whose memory cap `pdftoppm` inherits.
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';

/**
 * Draws page 1 of a PDF as a PNG that fits inside `size` x `size` pixels with the page's shape
 * kept, so it is never drawn larger than the thumbnail needs. Rejects, saying why, when `pdftoppm`
 * can't draw it or isn't installed.
 * @param {Buffer} file
 * @param {number} size
 * @returns {Promise<Buffer>}
 */
export function pdfFirstPage(file, size) {
  return new Promise((resolve, reject) => {
    // `-` reads the PDF from stdin; with no output name, the one page goes to stdout.
    const args = ['-f', '1', '-l', '1', '-singlefile', '-png', '-scale-to', String(size), '-'];
    const child = spawn('pdftoppm', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    /** @type {Buffer[]} */
    const output = [];
    /** @type {Buffer[]} */
    const errors = [];
    child.stdout.on('data', (/** @type {Buffer} */ chunk) => output.push(chunk));
    child.stderr.on('data', (/** @type {Buffer} */ chunk) => errors.push(chunk));
    child.on('error', (error) => {
      const missing = /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT';
      reject(missing ? new Error('pdftoppm was not found: install poppler-utils.') : error);
    });
    child.on('close', (code) => {
      const picture = Buffer.concat(output);
      if (code === 0 && picture.length > 0) {
        resolve(picture);
        return;
      }
      const why = Buffer.concat(errors).toString().trim().split('\n').at(-1) ?? '';
      reject(new Error(`pdftoppm could not draw page 1 of the PDF. ${why}`.trim()));
    });
    // pdftoppm may stop before reading the whole file; how it exits says why.
    child.stdin.on('error', () => undefined);
    child.stdin.end(file);
  });
}
