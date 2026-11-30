import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * Fails, telling the developer what to install, unless Poppler's `pdftoppm` (PDF thumbnails) and
 * `pdftotext` (PDF file text) can be run with this `PATH`. PDF tests call it first, so a computer
 * without Poppler fails them clearly instead of skipping them.
 */
export async function expectPoppler(path = process.env.PATH): Promise<void> {
  try {
    for (const program of ['pdftoppm', 'pdftotext']) {
      await promisify(execFile)(program, ['-v'], { env: { PATH: path } });
    }
  } catch {
    throw new Error(
      'PDF thumbnails and file text need Poppler: install poppler-utils (apt install poppler-utils, apk add poppler-utils or brew install poppler) so pdftoppm and pdftotext are on the PATH.',
    );
  }
}
