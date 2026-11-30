// The file text reader, run as a process of its own by `runInOwnProcess`: reads a file from stdin
// with the reader named by its one argument (see `readerOf` in text-types.ts for which stored type
// each reads), and writes the file's text to stdout as UTF-8, or why
// it has none to stderr, exiting with 1. Plain JavaScript, so Node runs this same file in tests and
// once built.
import { Buffer } from 'node:buffer';
import process from 'node:process';
import { TextDecoder } from 'node:util';
import { docText } from './doc-text.js';
import { emailText, htmlText } from './mail-text.js';
import { openDocumentText, sheetText, slidesText, wordText } from './office-text.js';
import { pdfText } from './pdf-text.js';

/**
 * The text of a plain text file (TXT, CSV, Markdown): strict UTF-8 (a byte order mark is dropped,
 * and a character cut at the file's end is left out), else the old Windows encoding
 * (Windows-1252), in which every byte is a character, so any file is read (the tidy-up drops
 * the control characters, a zero byte too).
 * @param {Buffer} file
 * @returns {string}
 */
function plainText(file) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(file, { stream: true });
  } catch {
    return new TextDecoder('windows-1252').decode(file);
  }
}

/**
 * The readers, by name: each reads the text of a file.
 * @satisfies {Record<string, (file: Buffer) => string | Promise<string>>}
 */
const readers = {
  plain: plainText,
  pdf: pdfText,
  doc: docText,
  word: wordText,
  sheet: sheetText,
  slides: slidesText,
  openDocument: openDocumentText,
  email: emailText,
  html: htmlText,
};

/** @typedef {keyof typeof readers} TextReaderName The name of a reader. */

try {
  const name = process.argv[2] ?? '';
  const read = Object.hasOwn(readers, name)
    ? readers[/** @type {TextReaderName} */ (name)]
    : undefined;
  if (!read) throw new Error(`There is no text reader named ${name}.`);
  /** @type {Buffer[]} */
  const chunks = await process.stdin.toArray();
  process.stdout.write(await read(Buffer.concat(chunks)));
} catch (error) {
  process.stderr.write(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
