import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { ProblemException } from '../api-pattern/problem.js';

/**
 * One answer for an option id that is malformed, unknown, removed, or not one of the field's
 * options (another field's, or another organization's), so ids can't be probed.
 */
export const optionNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'option_not_found',
    'This option does not exist in this field.',
  );

const OptionId = z.uuid();

/** True when `id` has an option id's format (a uuid); anything else is answered as not found. */
export const isOptionId = (id: string): boolean => OptionId.safeParse(id).success;

/**
 * One answer for option ids of a list filter that are malformed, unknown, removed, or not one of
 * the field's options they are named on, listing every one.
 */
export const optionsNotFound = (optionIds: string[]) =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'option_not_found',
    'Some of these options do not exist in their fields.',
    { members: { optionIds } },
  );

/** The `400` for an options call on a field of a type without options. */
export const fieldHasNoOptions = () =>
  new ProblemException(
    HttpStatus.BAD_REQUEST,
    'field_has_no_options',
    'Only select and multi-select fields have options.',
  );
