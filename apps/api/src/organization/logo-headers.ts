import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiProduces, ApiResponse } from '@nestjs/swagger';
import { problemContent } from '../api-pattern/problem.js';
import { cachedPictureHeaders } from '../api-pattern/served-file-headers.js';

/** A logo's headers: a PNG shown in place and cached for good (a new logo gets a new address). */
export function logoHeaders(size: number): Record<string, string> {
  return cachedPictureHeaders('image/png', size);
}

/** Documents fetching a logo: its PNG bytes, or a problem. */
export function LogoResponses() {
  return applyDecorators(
    ApiProduces('image/png'),
    ApiResponse({
      status: HttpStatus.OK,
      description: "The organization's logo, a PNG at most 512 px each way",
      content: { 'image/png': { schema: { type: 'string', format: 'binary' } } },
    }),
    ApiResponse({
      status: HttpStatus.UNAUTHORIZED,
      description: 'Not signed in (not_signed_in)',
      content: problemContent,
    }),
    ApiResponse({
      status: HttpStatus.NOT_FOUND,
      description:
        "Not the organization's current logo (old, made up or malformed), or its file is missing (logo_not_found)",
      content: problemContent,
    }),
  );
}

/** Documents the logo upload's own problems. */
export function LogoUploadResponses() {
  return applyDecorators(
    ApiResponse({
      status: HttpStatus.PAYLOAD_TOO_LARGE,
      description: 'The file is over 5 MB (logo_too_large)',
      content: problemContent,
    }),
    ApiResponse({
      status: HttpStatus.INSUFFICIENT_STORAGE,
      description: 'The server is out of storage space (storage_full)',
      content: problemContent,
    }),
  );
}
