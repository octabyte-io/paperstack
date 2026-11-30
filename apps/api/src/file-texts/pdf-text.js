// The text of a PDF, read by Poppler's `pdftotext`: a separate GPL program run as a process of its
// own. Plain JavaScript, run inside the file text reader's process, whose limits `pdftotext`
// shares.
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';

/**
 * The text layer of every page of a PDF, in normal reading order (no `-layout`), pages ended by a
 * page break. A scanned PDF gives only whitespace and page breaks. Rejects, saying why, when
 * `pdftotext` can't read the file (broken, or locked by a password) or isn't installed.
 * @param {Buffer} file
 * @returns {Promise<string>}
 */
export function pdfText(file) {
  return new Promise((resolve, reject) => {
    // `-` reads the PDF from stdin, and the second `-` writes its text to stdout.
    const args = ['-enc', 'UTF-8', '-eol', 'unix', '-', '-'];
    const child = spawn('pdftotext', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    /** @type {Buffer[]} */
    const output = [];
    /** @type {Buffer[]} */
    const errors = [];
    child.stdout.on('data', (/** @type {Buffer} */ chunk) => output.push(chunk));
    child.stderr.on('data', (/** @type {Buffer} */ chunk) => errors.push(chunk));
    child.on('error', (error) => {
      const missing = /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT';
      reject(missing ? new Error('pdftotext was not found: install poppler-utils.') : error);
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(output).toString('utf8'));
        return;
      }
      const why = Buffer.concat(errors).toString().trim().split('\n').at(-1) ?? '';
      reject(new Error(`pdftotext could not read the PDF. ${why}`.trim()));
    });
    // pdftotext may stop before reading the whole file; how it exits says why.
    child.stdin.on('error', () => undefined);
    child.stdin.end(file);
  });
}
