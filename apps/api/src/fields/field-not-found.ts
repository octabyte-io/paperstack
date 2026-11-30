import { HttpStatus } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { problemContent, ProblemException } from '../api-pattern/problem.js';

/**
 * One answer for a field id that is malformed, unknown, deleted or another organization's, so ids
 * can't be probed.
 */
export const fieldNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'field_not_found',
    'This field does not exist or you cannot see it.',
  );

const FieldId = z.uuid();

/** True when `id` has a field id's format (a uuid); anything else is answered as not found. */
export const isFieldId = (id: string): boolean => FieldId.safeParse(id).success;

/**
 * One answer for field ids of a list filter that are malformed, unknown, deleted or another
 * organization's, listing every one.
 */
export const fieldsNotFound = (fieldIds: string[]) =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'field_not_found',
    'Some of these fields do not exist or you cannot see them.',
    { members: { fieldIds } },
  );

/** Declares the `404` of a route that looks one field up by id. */
export const FieldNotFoundResponse = () =>
  ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: "No such field in the caller's organization, or a malformed id (field_not_found)",
    content: problemContent,
  });

/**
 * Declares the `404` of a route that sets or clears a field's value on a document; `also` names
 * more not-found answers the route has.
 */
export const DocumentFieldNotFoundResponse = (also = '') =>
  ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: `No such document in use (document_not_found) or no such field (field_not_found) in the caller's organization, or a malformed id${also}`,
    content: problemContent,
  });
