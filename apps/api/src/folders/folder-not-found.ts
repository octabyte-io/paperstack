import { HttpStatus } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { ProblemException, problemContent } from '../api-pattern/problem.js';

/**
 * One answer for a folder id that is malformed, unknown or another organization's, so ids can't be
 * probed.
 */
export const folderNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'folder_not_found',
    'This folder does not exist or you cannot see it.',
  );

const FolderId = z.uuid();

/** True when `id` has a folder id's format (a uuid); anything else is answered as not found. */
export const isFolderId = (id: string): boolean => FolderId.safeParse(id).success;

/**
 * A folder id as an input names it. Not checked as a uuid here: a malformed id answers 404 like an
 * unknown one, so ids can't be probed; `isFolderId` checks it where it is looked up.
 */
export const FolderIdInput = z.string();

/**
 * Declares the `404` of a route naming a folder, `what` saying which one (such as "parent
 * folder").
 */
export const FolderNotFoundResponse = (what = 'folder') =>
  ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: `No such ${what} in the caller's organization, or a malformed id (folder_not_found)`,
    content: problemContent,
  });
