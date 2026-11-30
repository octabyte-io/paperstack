import { Readable } from 'node:stream';
import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiProduces, ApiResponse } from '@nestjs/swagger';
import { canPreview, previewTypes } from '@paperstack/preview-rule';
import { ProblemException, problemContent } from '../api-pattern/problem.js';
import {
  DownloadFailureResponses,
  downloadHeaders,
  savedFileHeaders,
  type SentFile,
} from './download-headers.js';
import type { DocumentDownload } from './stored-download.js';

/** The most of a TXT a preview sends: its first 1 MB (ADR 0023). */
const textPreviewLimit = 1_048_576;

const textPlain = 'text/plain';

/** A version whose stored type can't be previewed: no fallback to a download. */
const documentHasNoPreview = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'document_has_no_preview',
    'This type of file has no preview. Download it to open it.',
  );

/**
 * Refuses a preview of a version of this stored type unless it is one of the five previewable
 * types (`409 document_has_no_preview`). Checked before storage is read.
 */
export function requirePreviewable(mimeType: string): void {
  if (!canPreview(mimeType)) throw documentHasNoPreview();
}

/**
 * How many of `bytes` (a file's first bytes, at most the limit) to send so no UTF-8 character is
 * cut in two: a character that would straddle the end is left out whole.
 */
function wholeCharacters(bytes: Buffer): number {
  // A character's lead byte sits at most 3 bytes before the end; continuation bytes are 10xxxxxx.
  for (let start = bytes.length - 1; start >= Math.max(0, bytes.length - 4); start -= 1) {
    const byte = bytes[start] ?? 0;
    if ((byte & 0xc0) === 0x80) continue;
    const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return start + length <= bytes.length ? bytes.length : start;
  }
  return bytes.length;
}

/** Reads a stream's first `limit` bytes (fewer when it is shorter), then lets the rest go. */
async function firstBytes(stream: Readable, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let read = 0;
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      chunks.push(bytes);
      read += bytes.length;
      if (read >= limit) break;
    }
  } finally {
    stream.destroy();
  }
  return Buffer.concat(chunks).subarray(0, limit);
}

/**
 * What a preview sends of an opened, previewable file: the file as it is, except a TXT, which is
 * cut to its first 1 MB on a UTF-8 character boundary when longer.
 */
export async function previewOf(file: DocumentDownload): Promise<DocumentDownload> {
  if (file.mimeType !== textPlain || file.size <= textPreviewLimit) return file;
  const start = await firstBytes(file.stream, textPreviewLimit);
  const sent = start.subarray(0, wholeCharacters(start));
  return { ...file, stream: Readable.from([sent]), size: sent.length };
}

/** A preview's headers: a download's, with a TXT always sent as UTF-8 text. */
export function previewHeaders(file: DocumentDownload): Record<string, string> {
  const headers = downloadHeaders(file);
  if (file.mimeType === textPlain) headers['content-type'] = 'text/plain; charset=utf-8';
  return headers;
}

/** The types a preview is sent as: each previewable type, a TXT as UTF-8. */
const sentTypes = previewTypes.map((type) =>
  type === textPlain ? 'text/plain; charset=utf-8' : type,
);

/** Documents a preview of `SentFile`: the file's bytes, the `409`, and a download's failures. */
export function PreviewResponses({
  of = 'The current version',
  savedAs = "the document's file name",
  notFound,
}: SentFile = {}) {
  return applyDecorators(
    ApiProduces(...sentTypes),
    ApiResponse({
      status: HttpStatus.OK,
      description: `${of}'s bytes, sent like a download (an attachment to save). A TXT is sent as UTF-8 and only its first 1 MB, cut on a character boundary`,
      content: Object.fromEntries(
        sentTypes.map((type) => [type, { schema: { type: 'string', format: 'binary' } }]),
      ),
      headers: savedFileHeaders(savedAs, 'The size in bytes of what is sent'),
    }),
    ApiResponse({
      status: HttpStatus.CONFLICT,
      description:
        'The file is not a PDF, JPG, PNG, WebP or TXT, so it has no preview (document_has_no_preview)',
      content: problemContent,
    }),
    DownloadFailureResponses(notFound),
  );
}
