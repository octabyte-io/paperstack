import { applyDecorators, HttpStatus, SetMetadata } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { ApiResponse } from '@nestjs/swagger';
import { internalReasonOf } from './internal-endpoint.js';
import { problemContent } from './problem.js';
import type { Route } from './routes.js';

const personOnlyKey = 'paperstack:person-only';

/**
 * Marks a public endpoint as being about the person calling (such as `GET /me`): an access token
 * may call it, a plugin token never (ADR 0072), as a plugin is no person. The API docs list its
 * `403 not_for_plugins`; internal endpoints refuse plugins too, but aren't in the public docs.
 */
export const PersonOnly = () =>
  applyDecorators(
    SetMetadata(personOnlyKey, true),
    ApiResponse({
      status: HttpStatus.FORBIDDEN,
      description: 'Never for a plugin token: it is about the person calling (not_for_plugins)',
      content: problemContent,
    }),
  );

/**
 * Whether a plugin token is refused at a route (`403 not_for_plugins`): every internal endpoint,
 * and every endpoint marked `@PersonOnly()`.
 */
export const refusesPlugins = (reflector: Reflector, targets: Route['targets']): boolean =>
  internalReasonOf(reflector, targets) !== undefined ||
  reflector.getAllAndOverride<boolean | undefined>(personOnlyKey, targets) === true;
