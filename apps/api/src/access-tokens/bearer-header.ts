import { HttpStatus } from '@nestjs/common';
import { bearerChallenge } from '../api-pattern/bearer-challenge.js';
import { ProblemException } from '../api-pattern/problem.js';
import type { Scope } from '../roles/scopes.js';

// How a script sends its access token, and the refusals only a token call can get. The token is
// read from the `Authorization: Bearer` header alone, never from the address.

/** What a request's `Authorization` header says about an access token. */
export type BearerHeader =
  /** No `Bearer` header: a browser's call, or one through a proxy's own scheme (basic auth). */
  | { sent: false }
  /** A `Bearer` header with no value, several values, or beside another `Authorization` header. */
  | { sent: true; broken: true }
  /** One `Bearer` header with one value, of whatever shape. */
  | { sent: true; broken: false; token: string };

const isBearer = (value: string) => /^bearer(?:\s|$)/iu.test(value.trim());

/**
 * Reads the access token `request` sends. Only the `Bearer` scheme counts, in any case; other
 * schemes are ignored as if absent. Every `Authorization` header is looked at, from the raw ones,
 * since Node keeps only the first.
 */
export function readBearer(request: { rawHeaders: string[] }): BearerHeader {
  const values = request.rawHeaders.filter(
    (_, at, raw) => at % 2 === 1 && raw[at - 1]?.toLowerCase() === 'authorization',
  );
  const bearers = values.filter(isBearer);
  if (bearers.length === 0) return { sent: false };
  const [, ...words] = (bearers[0] ?? '').trim().split(/\s+/u);
  const [token] = words;
  if (values.length > 1 || words.length !== 1 || token === undefined) {
    return { sent: true, broken: true };
  }
  return { sent: true, broken: false, token };
}

export const invalidRequest = () =>
  new ProblemException(
    HttpStatus.BAD_REQUEST,
    'invalid_request',
    'The Authorization header must be `Bearer <access token>`.',
    { headers: { 'www-authenticate': bearerChallenge('invalid_request') } },
  );

/** One answer for every token that doesn't work, whatever the reason, so nothing is learned. */
export const invalidToken = () =>
  new ProblemException(
    HttpStatus.UNAUTHORIZED,
    'invalid_token',
    "This access token isn't valid. It may be mistyped, expired or revoked.",
    { headers: { 'www-authenticate': bearerChallenge('invalid_token') } },
  );

export const notForAccessTokens = () =>
  new ProblemException(
    HttpStatus.FORBIDDEN,
    'not_for_access_tokens',
    "This can't be done with an access token. Sign in to PaperStack in a browser to do it.",
  );

export const notForPlugins = () =>
  new ProblemException(
    HttpStatus.FORBIDDEN,
    'not_for_plugins',
    "A plugin can't do this. It is only for people.",
  );

export const insufficientScope = (scope: Scope) =>
  new ProblemException(
    HttpStatus.FORBIDDEN,
    'insufficient_scope',
    `This access token doesn't have the \`${scope}\` scope.`,
    { headers: { 'www-authenticate': bearerChallenge('insufficient_scope', scope) } },
  );
