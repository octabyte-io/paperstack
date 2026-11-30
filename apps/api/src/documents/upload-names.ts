import { documentNameMaxLength } from '../database/schema/index.js';

/** An extension longer than this (in characters, dot included) is not kept when shortening. */
const extensionMaxLength = 32;

/** Shortens a name to the limit (in code points, as Postgres counts), keeping its extension. */
function shorten(name: string): string {
  const characters = Array.from(name);
  if (characters.length <= documentNameMaxLength) return name;
  const dot = characters.lastIndexOf('.');
  const extension =
    dot > 0 && characters.length - dot <= extensionMaxLength ? characters.slice(dot) : [];
  const stem = characters.slice(0, documentNameMaxLength - extension.length).join('');
  return stem.trimEnd() + extension.join('');
}

/**
 * The file name for an uploaded file's name: path parts stripped (`C:\x\a.pdf` gives `a.pdf`),
 * control characters removed, NFC, trimmed, and shortened to 255 characters keeping the extension.
 * `undefined` when nothing usable is left (empty, `.` or `..`).
 */
export function fileNameFrom(filename: string): string | undefined {
  const lastPart = filename.split(/[/\\]/).pop() ?? '';
  const name = lastPart
    .replace(/\p{Cc}/gu, '')
    .normalize('NFC')
    .trim();
  if (name === '' || name === '.' || name === '..') return undefined;
  return shorten(name);
}

/**
 * A new document's title: its file name without the extension (the last dot and what follows,
 * unless that dot starts the name), trimmed at the end; the whole file name when it has no
 * extension (`README`, `.bashrc`). The migration that added titles backfilled them by the same rule.
 */
export function titleFrom(fileName: string): string {
  return fileName.replace(/^(.+?)\s*\.[^.]*$/u, '$1');
}

/**
 * A file name made of `fileName`'s stem (as its title would be) and the extension of `from` in
 * small letters (none when it has none): "Signed lease.pdf" and "scan_0042.DOCX" give
 * "Signed lease.docx". Shortened to
 * 255 characters keeping the extension.
 */
export function withExtensionOf(fileName: string, from: string): string {
  const extension = /^.+?(\.[^.]*)$/u.exec(from)?.[1]?.toLowerCase() ?? '';
  return shorten(titleFrom(fileName) + extension);
}

const mimeType = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;

/**
 * A stored MIME type made safe to send: lowercased, parameters stripped, and
 * `application/octet-stream` when empty or malformed.
 */
export function mimeTypeFrom(sent: string | undefined): string {
  const bare = (sent ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return mimeType.test(bare) && bare.length <= 255 ? bare : 'application/octet-stream';
}
