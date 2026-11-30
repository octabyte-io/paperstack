import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiProduces, ApiResponse } from '@nestjs/swagger';
import contentDisposition from 'content-disposition';
import { problemContent } from '../api-pattern/problem.js';
import { servedFileHeaders } from '../api-pattern/served-file-headers.js';
import type { DocumentDownload } from './stored-download.js';
import { fileNameFrom, mimeTypeFrom } from './upload-names.js';

/**
 * `attachment` with an ASCII `filename` (other characters become `?`) and, when needed, a UTF-8
 * `filename*`. The stored name goes through the upload's name rules again (folder parts, `/` or `\`,
 * and control characters removed; never percent-decoded); `document` when nothing usable is left.
 */
function attachment(fileName: string): string {
  const saved = fileNameFrom(fileName) ?? 'document';
  return contentDisposition(saved, { fallback: saved.replace(/[^\x20-\x7e]/gu, '?') });
}

/**
 * Every download's headers: always "save, never open" (attachment, nosniff, a sandbox policy,
 * same-origin only), never cached, no ranges, and the type only when it is a well-formed MIME type.
 */
export function downloadHeaders(file: DocumentDownload): Record<string, string> {
  return {
    'content-type': mimeTypeFrom(file.mimeType),
    'content-length': String(file.size),
    'content-disposition': attachment(file.fileName),
    ...servedFileHeaders,
    'cache-control': 'private, no-store',
    'accept-ranges': 'none',
  };
}

/**
 * The headers documented on an answer that sends a file to save: its name (`savedAs`) and size
 * (`size` saying what it counts).
 */
export const savedFileHeaders = (savedAs: string, size = 'The file size in bytes') => ({
  'Content-Disposition': {
    description: `\`attachment\` with ${savedAs} as \`filename\` and \`filename*\``,
    schema: { type: 'string' as const },
  },
  'Content-Length': { description: size, schema: { type: 'integer' as const } },
});

/**
 * Documents the failures a download of a document's file shares with its preview: not signed in,
 * not found (`notFound` saying when) and the stored file missing or unreadable.
 */
export function DownloadFailureResponses(
  notFound = "No such document in the caller's organization, or a malformed id (document_not_found)",
) {
  return applyDecorators(
    ApiResponse({
      status: HttpStatus.UNAUTHORIZED,
      description: 'Not signed in (not_signed_in)',
      content: problemContent,
    }),
    ApiResponse({
      status: HttpStatus.NOT_FOUND,
      description: notFound,
      content: problemContent,
    }),
    ApiResponse({
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      description:
        'The file is missing from storage (document_file_missing) or could not be read (internal_error)',
      content: problemContent,
    }),
  );
}

/**
 * Which file an answer that sends one documents, for a download or a preview: the current
 * version's by default; `of` names another version, `savedAs` its saved name and `notFound` its
 * `404` cases.
 */
export interface SentFile {
  of?: string;
  savedAs?: string;
  notFound?: string;
}

/** Documents a download of `SentFile`: the file's bytes with their name and size, or a problem. */
export function DownloadResponses({
  of = 'The current version',
  savedAs = "the document's file name",
  notFound,
}: SentFile = {}) {
  return applyDecorators(
    ApiProduces('application/octet-stream'),
    ApiResponse({
      status: HttpStatus.OK,
      description: `${of}'s bytes, as an attachment to save`,
      content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
      headers: savedFileHeaders(savedAs),
    }),
    DownloadFailureResponses(notFound),
  );
}
