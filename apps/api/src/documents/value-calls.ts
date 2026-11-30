import { HttpStatus } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { problemContent, ProblemException } from '../api-pattern/problem.js';

// A select field's one option is set with the field-level call, a multi-select field's options are
// added and removed one at a time with the per-option calls; each refusal names the right call.

/** The `400` for the field-level `PUT` on a multi-select field. */
export const useOptionCalls = () =>
  new ProblemException(
    HttpStatus.BAD_REQUEST,
    'use_option_calls',
    "Add or remove a multi-select field's options one at a time with PUT or DELETE /api/v1/documents/{id}/fields/{fieldId}/options/{optionId}.",
  );

/** The `400` for a per-option call on a select field. */
export const useFieldCall = () =>
  new ProblemException(
    HttpStatus.BAD_REQUEST,
    'use_field_call',
    'Choose a select field\'s one option with PUT /api/v1/documents/{id}/fields/{fieldId} and { "value": "<optionId>" }, or clear it with DELETE on the same address.',
  );

/** Declares the `400` of a per-option value call. */
export const OptionCallRefusedResponse = () =>
  ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'A select field, whose one option is set with PUT /api/v1/documents/{id}/fields/{fieldId} (use_field_call), or a field of a type without options (field_has_no_options)',
    content: problemContent,
  });
