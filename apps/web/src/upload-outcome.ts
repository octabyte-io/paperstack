import type { UploadOutcome } from './upload-answer';

/** How far the browser says the upload body has gone (an upload `progress` event has these). */
interface SentSoFar {
  lengthComputable: boolean;
  loaded: number;
  total: number;
}

/** Where an upload into folder `folderId` is sent; with no folder it lands at the top. */
export function uploadAddress(folderId: string | undefined): string {
  return folderId === undefined
    ? '/api/v1/documents'
    : `/api/v1/documents?${new URLSearchParams({ folder: folderId }).toString()}`;
}

/** Where a new version of document `documentId` is sent. */
export function versionUploadAddress(documentId: string): string {
  return `/api/v1/documents/${encodeURIComponent(documentId)}/versions`;
}

/** How much of the body is sent, from 0 to 1; `undefined` while the browser can't tell. */
export function sentShare({ lengthComputable, loaded, total }: SentSoFar): number | undefined {
  return lengthComputable && total > 0 ? loaded / total : undefined;
}

/**
 * How an upload ended when the api answered: its status, its body if that is JSON, and its
 * `Retry-After` header when it has one.
 */
export function answeredOutcome(
  status: number,
  responseText: string,
  retryAfter: string | null = null,
): Extract<UploadOutcome, { kind: 'answered' }> {
  let body: unknown;
  try {
    body = JSON.parse(responseText);
  } catch {
    body = undefined;
  }
  return { kind: 'answered', status, body, ...(retryAfter !== null && { retryAfter }) };
}
