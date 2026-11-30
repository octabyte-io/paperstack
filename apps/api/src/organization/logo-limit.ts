import { HttpStatus } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';
import { MEGABYTE } from '../settings/settings.js';
import { refusesLength, type SizeLimit } from '../uploads/upload-limit.js';

/**
 * The largest logo file, fixed (not a setting). A logo is read into memory to convert it, unlike
 * documents, which stream to storage; this small cap is what makes that safe.
 */
export const logoMaxSizeBytes = 5 * MEGABYTE;

/** The logo upload's ceiling: `413 logo_too_large`, kept apart from documents' `file_too_large`. */
export const logoLimit: SizeLimit = {
  refusesLength: (contentLength) => refusesLength(contentLength, logoMaxSizeBytes),
  fileTooLarge: () =>
    new ProblemException(
      HttpStatus.PAYLOAD_TOO_LARGE,
      'logo_too_large',
      'The largest logo you can upload is 5 MB.',
    ),
};
