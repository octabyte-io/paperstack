import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiResponse } from '@nestjs/swagger';
import { type ProblemException, problemContent } from '../api-pattern/problem.js';
import { validationFailed } from '../api-pattern/validation.js';

/**
 * The `400 validation_failed` on `file` for an upload that holds no file: a form without a `file`
 * part, or a body that isn't `multipart/form-data` at all (going by its content type).
 */
export function noFileSent(contentType: string | undefined): ProblemException {
  const multipart = contentType?.toLowerCase().startsWith('multipart/');
  return validationFailed([
    { field: 'file', message: multipart ? 'Required.' : 'Must be sent as multipart/form-data.' },
  ]);
}

/**
 * Documents an endpoint's body as a `multipart/form-data` form with one part, `file`; with
 * `changeNote`, an optional `changeNote` text field before it.
 */
export const FileUploadBody = ({ changeNote = false } = {}) =>
  applyDecorators(
    ApiConsumes('multipart/form-data'),
    ApiBody({
      required: true,
      schema: {
        type: 'object',
        required: ['file'],
        additionalProperties: false,
        properties: {
          ...(changeNote && {
            changeNote: {
              type: 'string',
              maxLength: 255,
              description:
                'What changed, on one line; trimmed, empty means none. Must come before the file.',
            },
          }),
          file: { type: 'string', format: 'binary' },
        },
      },
    }),
  );

/** Declares the `413` and `415` of an endpoint that takes an uploaded file. */
export const RefusedFileResponses = () =>
  applyDecorators(
    ApiResponse({
      status: HttpStatus.PAYLOAD_TOO_LARGE,
      description: 'The file is over the upload size limit (file_too_large, with maxSizeBytes)',
      content: problemContent,
    }),
    ApiResponse({
      status: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      description:
        "The file's first bytes show a type that isn't allowed, or no known type (file_type_not_allowed, with detectedType)",
      content: problemContent,
    }),
  );
