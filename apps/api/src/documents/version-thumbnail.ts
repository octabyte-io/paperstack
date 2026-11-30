import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiProduces, ApiResponse } from '@nestjs/swagger';
import { ProblemException, problemContent } from '../api-pattern/problem.js';

/**
 * Where version `versionNumber` of a document's thumbnail is fetched from. A document's id plus a
 * version number is never reused and a thumbnail never changes, so browsers may cache it for good.
 */
export const thumbnailUrl = (documentId: string, versionNumber: number): string =>
  `/api/v1/documents/${documentId}/versions/${String(versionNumber)}/thumbnail`;

/**
 * One answer for every thumbnail that can't be served: a malformed or unknown document id or
 * version number, another organization's or a trashed document, a thumbnail not made (yet), and a
 * stored file gone missing, so ids can't be probed.
 */
export const thumbnailNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'thumbnail_not_found',
    'This thumbnail does not exist.',
  );

/** Documents fetching a thumbnail: its WebP bytes, or a problem. */
export function ThumbnailResponses() {
  return applyDecorators(
    ApiProduces('image/webp'),
    ApiResponse({
      status: HttpStatus.OK,
      description: "The version's thumbnail, a WebP at most 200 px each way",
      content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } },
    }),
    ApiResponse({
      status: HttpStatus.NOT_FOUND,
      description:
        "No such document in use in the caller's organization or no such version of it (unknown or malformed), or its thumbnail is not made, failed or its file is missing (thumbnail_not_found)",
      content: problemContent,
    }),
  );
}
