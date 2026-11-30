// The check OCR's tests start with: the real programs must be there, or the tests fail saying what
// to install. They are never skipped.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { installHint, programPath } from '../src/programs.js';

/**
 * Fails, telling the developer what to install, unless `tesseract` with its English data and
 * libvips' `vipsthumbnail` are in the fixed folders OCR runs them from (`folders`, OCR's own when
 * left out).
 */
export async function expectTesseract(folders?: readonly string[]): Promise<void> {
  try {
    await programPath('vipsthumbnail', folders);
    const tesseract = await programPath('tesseract', folders);
    const { stdout } = await promisify(execFile)(tesseract, ['--list-langs']);
    if (!stdout.split('\n').includes('eng')) throw new Error('No English data');
  } catch {
    throw new Error(
      `OCR's tests need tesseract, its English data and libvips' vipsthumbnail: install them (${installHint}).`,
    );
  }
}
