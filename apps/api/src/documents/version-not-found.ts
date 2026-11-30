import { HttpStatus } from '@nestjs/common';
import { ProblemException } from '../api-pattern/problem.js';

/** A version number as an address writes it: 1 or more, no sign, no leading zero, fits Postgres. */
const versionNumberFormat = /^[1-9][0-9]{0,8}$/;

/** True when `number` has a version number's format; anything else is answered as not found. */
export const isVersionNumber = (number: string): boolean => versionNumberFormat.test(number);

/**
 * One answer for a version number that is malformed or that the document never had, so it can be
 * told apart from a missing document.
 */
export const versionNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'version_not_found',
    'This version of the document does not exist.',
  );

/** The version asked to be restored is already the document's newest: there is nothing to do. */
export const versionIsCurrent = () =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'version_is_current',
    'This version is already the current one.',
  );
