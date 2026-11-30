import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { ProblemException } from '../api-pattern/problem.js';

/** One answer for a tag id that is malformed, unknown or another organization's, so ids can't be probed. */
export const tagNotFound = () =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'tag_not_found',
    'This tag does not exist or you cannot see it.',
  );

const TagId = z.uuid();

/** True when `id` has a tag id's format (a uuid); anything else is answered as not found. */
export const isTagId = (id: string): boolean => TagId.safeParse(id).success;

/**
 * One answer for tag ids of a bulk change or a list filter that are malformed, unknown or another
 * organization's, listing every one.
 */
export const tagsNotFound = (tagIds: string[]) =>
  new ProblemException(
    HttpStatus.NOT_FOUND,
    'tag_not_found',
    'Some of these tags do not exist or you cannot see them.',
    { members: { tagIds } },
  );
