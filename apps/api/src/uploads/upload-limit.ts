import { HttpStatus } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';
import { MEGABYTE } from '../settings/settings.js';
import type { AllowedTypeListing, AllowedTypes } from './known-types.js';

/** Room for the multipart wrapping around the file (boundaries, part headers) in a request's length. */
const formAllowance = 64 * 1024;

/** A ceiling on one uploaded file, as the upload errors interceptor applies it. */
export interface SizeLimit {
  /** Whether a request announcing this `Content-Length` is too long to hold a file within the limit. */
  refusesLength(contentLength: string | undefined): boolean;
  /** The `413` answer for a file over the limit. */
  fileTooLarge(): ProblemException;
}

/** Whether a request announcing `contentLength` can't hold a file of at most `maxSizeBytes`. */
export function refusesLength(contentLength: string | undefined, maxSizeBytes: number): boolean {
  return Number(contentLength) > maxSizeBytes + formAllowance;
}

/**
 * The install-wide limits on one uploaded file: its size (`UPLOAD_MAX_SIZE_MB`) and its types
 * (`UPLOAD_ALLOWED_TYPES`). Inject it by its class; `UploadsModule` provides the one instance.
 */
export class UploadLimit implements SizeLimit {
  readonly maxSizeBytes: number;

  constructor(
    readonly maxSizeMegabytes: number,
    readonly allowedTypes: AllowedTypes,
  ) {
    this.maxSizeBytes = maxSizeMegabytes * MEGABYTE;
  }

  /** Whether a request announcing this `Content-Length` is too long to hold a file within the limit. */
  refusesLength(contentLength: string | undefined): boolean {
    return refusesLength(contentLength, this.maxSizeBytes);
  }

  /** These limits as clients are told them (`GET /api/v1/uploads/limits`). */
  forClients(): { maxSizeBytes: number; allowedTypes: AllowedTypeListing[] | null } {
    return { maxSizeBytes: this.maxSizeBytes, allowedTypes: this.allowedTypes.toList() };
  }

  /** The `413 file_too_large` answer, telling the client the limit. */
  fileTooLarge(): ProblemException {
    return new ProblemException(
      HttpStatus.PAYLOAD_TOO_LARGE,
      'file_too_large',
      `The largest file you can upload is ${String(this.maxSizeMegabytes)} MB.`,
      { members: { maxSizeBytes: this.maxSizeBytes } },
    );
  }
}
