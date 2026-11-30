// Tesseract's language folder: where the built-in languages' `.traineddata` files are, found only
// among fixed folders, as OCR's programs are. Its `extra` subfolder holds the added languages: the
// shipped `compose.yaml` mounts the `ocr-languages` folder there, read-only in the worker (ADR 0117);
// the api has it too, writable, only for backups.
import { stat } from 'node:fs/promises';

import { MissingProgram } from './programs.js';

/**
 * Where Tesseract's languages may be: Alpine (the image), Debian's Tesseract 5 and 4, then a
 * hand-built one and Homebrew (a Mac).
 */
const languageFolders = [
  '/usr/share/tessdata',
  '/usr/share/tesseract-ocr/5/tessdata',
  '/usr/share/tesseract-ocr/4.00/tessdata',
  '/usr/local/share/tessdata',
  '/opt/homebrew/share/tessdata',
];

/** The subfolder of the language folder that holds the added languages. */
export const addedFolder = 'extra';

/** Tesseract's language folder: the first of the fixed folders there is. */
export async function languageFolder(): Promise<string> {
  for (const folder of languageFolders) {
    try {
      if ((await stat(folder)).isDirectory()) return folder;
    } catch {
      // Not this one: look at the next.
    }
  }
  throw new MissingProgram(`Tesseract’s languages were not found in ${languageFolders.join(', ')}`);
}
