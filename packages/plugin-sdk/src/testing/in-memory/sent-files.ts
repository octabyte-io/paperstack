// The files an upload or a new version sends, read as the real api reads them: any bytes with the
// file name and type sent, the name tidied, the type made safe; and the duplicate check, which
// names the documents already keeping the same bytes.
import { createHash } from 'node:crypto';

import { validationFailed } from './refusal.js';
import { type SentForm, sentFormOf } from './sent-form.js';
import { compare, isInTrash, isInUse } from './seen.js';
import type { Sight } from './sight.js';
import type { Moment, StoredDocument, World } from './world.js';

/** The file name of an uploaded file: path parts and control characters gone, NFC, trimmed. */
function fileNameFrom(sent: string): string {
  const name = (sent.split(/[/\\]/u).pop() ?? '')
    .replace(/\p{Cc}/gu, '')
    .normalize('NFC')
    .trim();
  if (name === '' || name === '.' || name === '..') {
    throw validationFailed([{ field: 'file', message: 'Must have a file name.' }]);
  }
  return name;
}

/** A new document's title: its file name without the extension. */
export const titleFrom = (fileName: string) => fileName.replace(/^(.+?)\s*\.[^.]*$/u, '$1');

/** `fileName`'s stem with the extension of `from` in small letters (none when it has none). */
export function withExtensionOf(fileName: string, from: string): string {
  const extension = /^.+?(\.[^.]*)$/u.exec(from)?.[1]?.toLowerCase() ?? '';
  return titleFrom(fileName) + extension;
}

/** A MIME type made safe to keep: lowercased, without parameters, else `application/octet-stream`. */
function mimeTypeFrom(sent: string): string {
  const bare = (sent.split(';')[0] ?? '').trim().toLowerCase();
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/u.test(bare) ? bare : 'application/octet-stream';
}

/** A file as sent, read whole. */
export interface SentFile {
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

/** The multipart form sent, or `400 validation_failed` on `file` when there is none. */
export async function formOf(request: Request): Promise<SentForm> {
  const form = await sentFormOf(request);
  if (form) return form;
  const multipart = request.headers.get('content-type')?.toLowerCase().startsWith('multipart/');
  const message = multipart ? 'Required.' : 'Must be sent as multipart/form-data.';
  throw validationFailed([{ field: 'file', message }]);
}

/** The file part of `form`, or `400 validation_failed` on `file`. */
export function fileOf(form: SentForm): SentFile {
  const file = form.get('file');
  if (file === null || typeof file === 'string') {
    throw validationFailed([{ field: 'file', message: 'Required.' }]);
  }
  const { bytes } = file;
  return {
    fileName: fileNameFrom(file.name),
    mimeType: mimeTypeFrom(file.type),
    bytes,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

/** What a duplicate check leaves out: the document or the version an upload just made. */
interface LeaveOut {
  readonly documentId?: string;
  readonly versionId?: string;
}

/**
 * The documents `sight` sees (in the trash too) keeping a version with the SHA-256 `sha256`, each
 * named once by its newest such version: those in use first, then trashed ones, each newest first
 * by that version's time; at most 10.
 */
export function duplicatesOf(world: World, sight: Sight, sha256: string, leaveOut: LeaveOut = {}) {
  const found: { document: StoredDocument; number: number; at: Moment }[] = [];
  for (const document of world.documents.values()) {
    if (document.id === leaveOut.documentId) continue;
    if (!isInUse(sight, document) && !isInTrash(sight, document)) continue;
    const newest = document.versions.findLast(
      (version) => version.sha256 === sha256 && version.id !== leaveOut.versionId,
    );
    if (newest) found.push({ document, number: newest.number, at: newest.createdAt });
  }
  return found
    .toSorted(
      (a, b) =>
        Number(a.document.trashed !== undefined) - Number(b.document.trashed !== undefined) ||
        compare(b.at.exact, a.at.exact) ||
        compare(b.document.id, a.document.id),
    )
    .slice(0, 10)
    .map(({ document, number }) => ({
      documentId: document.id,
      title: document.title,
      versionNumber: number,
      isCurrentVersion: number === document.versions.length,
      inTrash: document.trashed !== undefined,
    }));
}
