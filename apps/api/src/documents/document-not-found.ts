import { HttpStatus } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { ProblemException, problemContent } from '../api-pattern/problem.js';

/**
 * One answer for an id that is malformed, unknown, another organization's or in the wrong place
 * (in the trash, or not in it), so ids can't be probed.
 */
export const documentNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'document_not_found',
    'This document does not exist or you cannot see it.',
  );

const DocumentId = z.uuid();

/** True when `id` has a document id's format (a uuid); anything else is answered as not found. */
export const isDocumentId = (id: string): boolean => DocumentId.safeParse(id).success;

/**
 * Declares the `404` of a route that looks one document up by id, `where` saying where it must be
 * (such as "in the caller's organization's trash").
 */
export const DocumentNotFoundResponse = (where = "in the caller's organization") =>
  ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: `No such document ${where}, or a malformed id (document_not_found)`,
    content: problemContent,
  });

/**
 * One answer for document ids of a bulk change that are malformed, unknown, another organization's
 * or in the trash, listing every one.
 */
export const documentsNotFound = (documentIds: string[]) =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'document_not_found',
    'Some of these documents do not exist or you cannot see them.',
    { members: { documentIds } },
  );
