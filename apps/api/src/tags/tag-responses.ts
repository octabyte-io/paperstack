import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { documentTagsMax } from '@paperstack/limits';
import { problemContent } from '../api-pattern/problem.js';

/** Declares the `404` of a route that looks one tag up by id. */
export const TagNotFoundResponse = () =>
  ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: "No such tag in the caller's organization, or a malformed id (tag_not_found)",
    content: problemContent,
  });

/** Declares the `409` of a route that names a tag. */
export const TagNameTakenResponse = () =>
  ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'Another tag of the organization has this name, ignoring case (tag_name_taken); the problem carries it as `tag`',
    content: problemContent,
  });

/** Declares the `404` of a route changing one tag on one document. */
export const DocumentTagNotFoundResponse = () =>
  ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such document in use (document_not_found) or no such tag (tag_not_found) in the caller's organization, or a malformed id",
    content: problemContent,
  });

/** Declares the `409` of a route adding a tag to a document. */
export const TooManyTagsResponse = () =>
  ApiResponse({
    status: HttpStatus.CONFLICT,
    description: `The document already has ${String(documentTagsMax)} tags (too_many_tags)`,
    content: problemContent,
  });

/** Declares the `404` and `409` of the route changing tags on many documents at once. */
export const BulkTagResponses = () =>
  applyDecorators(
    ApiResponse({
      status: HttpStatus.NOT_FOUND,
      description:
        "Some documents aren't in use (document_not_found, listing them as documentIds) or some tags don't exist (tag_not_found, listing them as tagIds) in the caller's organization, or are malformed",
      content: problemContent,
    }),
    ApiResponse({
      status: HttpStatus.CONFLICT,
      description: `Adding would give some documents more than ${String(documentTagsMax)} tags (too_many_tags, listing them as documentIds)`,
      content: problemContent,
    }),
  );
