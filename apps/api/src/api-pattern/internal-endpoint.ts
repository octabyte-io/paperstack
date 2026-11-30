import { SetMetadata } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { Route } from './routes.js';

const internalEndpointKey = 'paperstack:internal-endpoint';

/**
 * Marks an endpoint (or every endpoint of a controller) internal: a browser-only step of
 * PaperStack's own web app, hidden from the API docs and never open to an access token (see the
 * ADR on the API docs showing exactly what an access token may call). Every route without it is a
 * public endpoint. `reason` says in one line why it is internal. Not to be confused with
 * `@Public()`, which opens an endpoint to callers who are not signed in.
 *
 * Every internal endpoint is also written on the approved list in `internal-endpoint.test.ts`.
 */
export function InternalEndpoint(reason: string): ClassDecorator & MethodDecorator {
  if (reason.trim() === '' || reason.includes('\n')) {
    throw new Error('An internal endpoint needs a one-line reason');
  }
  return SetMetadata(internalEndpointKey, reason);
}

/** Why a route is internal, read off its handler first, then its controller; none if public. */
export const internalReasonOf = (
  reflector: Reflector,
  targets: Route['targets'],
): string | undefined =>
  reflector.getAllAndOverride<string | undefined>(internalEndpointKey, targets);
