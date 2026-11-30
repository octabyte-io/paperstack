import type { TextReaderName } from './text-reader.js';

/**
 * The stored types whose file text is read, each with the reader that reads it (its name in the
 * reader process, `text-reader.js`): the one list a new type is added to. Judged by the type stored
 * on the version, found from the file's first bytes (ADR 0014), never by its name. Every other type
 * gets no text job at all and is found by its name only.
 */
const readers: ReadonlyMap<string, TextReaderName> = new Map([
  ['text/plain', 'plain'],
  ['text/csv', 'plain'],
  ['text/markdown', 'plain'],
  ['application/pdf', 'pdf'],
  ['application/msword', 'doc'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'word'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'sheet'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'slides'],
  ['application/vnd.oasis.opendocument.text', 'openDocument'],
  ['application/vnd.oasis.opendocument.spreadsheet', 'openDocument'],
  ['application/vnd.oasis.opendocument.presentation', 'openDocument'],
  // Email and web pages: stored only once an admin allowed them, then read whatever the setting is now.
  ['message/rfc822', 'email'],
  ['text/html', 'html'],
]);

/** The stored types whose file text is read. */
export const textTypes: readonly string[] = [...readers.keys()];

/** Whether the file text of a version of this stored type is read. */
export function readsText(mimeType: string): boolean {
  return readers.has(mimeType);
}

/** The reader the file text of this stored type is read by, if it is read. */
export function readerOf(mimeType: string): TextReaderName | undefined {
  return readers.get(mimeType);
}

/** A CSV's stored type: its file text is tidied, and quoted, row by row. */
export const csvType = 'text/csv';

/**
 * How many bytes of a stored file of this type its text is read from: plain text files only their
 * first 4 MB, all for the rest.
 */
export function bytesToRead(mimeType: string): number {
  return readerOf(mimeType) === 'plain' ? 4 * 1024 * 1024 : Number.POSITIVE_INFINITY;
}
