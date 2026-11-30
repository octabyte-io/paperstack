import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Logger } from '@nestjs/common';
import { pathOf, stopwatch } from '@paperstack/error-reports';
import type { LogFields } from './app-logger.js';
import { type RequestContext, runInRequestContext } from './request-context.js';

/** The header the request id comes in on (from web) and goes back out on. */
const requestIdHeader = 'x-request-id';

/** The longest request id the api takes; anything longer is replaced, unread. */
const requestIdMaxLength = 36;

/** Our request id: a random UUID, as `crypto.randomUUID()` makes it (web makes the same). */
const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The id a request is known by: the one it came with when that is ours, else a new one. */
function requestIdOf(request: IncomingMessage): string {
  const sent = request.headers[requestIdHeader];
  const usable =
    typeof sent === 'string' && sent.length <= requestIdMaxLength && requestIdPattern.test(sent);
  return usable ? sent : randomUUID();
}

/** Health and readiness, asked every few seconds by Docker and proxies: quiet unless they fail. */
export const probePaths: ReadonlySet<string> = new Set(['/api/health', '/api/ready']);

const logger = new Logger('Request');

/** The request's ending line: never its query, the full address or the body (ADR 0130). */
type EndingFields = LogFields & { method: string; path: string; status: number };

/**
 * Writes the ending line of a probe (health, readiness, a metrics scrape): at `debug` when it
 * answered well, as an error when it failed.
 */
export function logProbeEnding(fields: EndingFields): void {
  if (fields.status < 400) logger.debug('Request ended', fields);
  else logger.error('Request ended', fields);
}

/** Writes the one line a request gets when it ends, at `debug` for a probe that answered well. */
function logEnding(fields: EndingFields): void {
  if (probePaths.has(fields.path)) logProbeEnding(fields);
  else logger.log('Request ended', fields);
}

/**
 * The api's first middleware: gives the request its id (the one web sent when it is ours, else a
 * new one), returns it in `X-Request-Id`, holds it in the request context for every line the
 * request logs, and writes the request's ending line.
 */
export function requestIdMiddleware(
  request: IncomingMessage,
  response: ServerResponse,
  next: () => void,
): void {
  const took = stopwatch();
  const context: RequestContext = { requestId: requestIdOf(request) };
  response.setHeader(requestIdHeader, context.requestId);
  const method = request.method ?? '';
  const path = pathOf(request.url);
  response.once('close', () => {
    runInRequestContext(context, () => {
      logEnding({
        method,
        path,
        status: response.statusCode,
        durationMs: took(),
        ...context.doer,
      });
    });
  });
  runInRequestContext(context, next);
}
