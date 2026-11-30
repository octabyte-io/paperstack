import { randomUUID } from 'node:crypto';
import { subscribe } from 'node:diagnostics_channel';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pathOf, stopwatch } from '@paperstack/error-reports';
import { requestIdHeader } from './request-id';
import type { TrustsProxy } from './trusted-proxies';
import { decideVisitor } from './visitor';
import type { WebLog } from './web-log';

/** The parts of an incoming request the request-start hook reads and writes. */
interface StartedRequest {
  method?: IncomingMessage['method'];
  url?: IncomingMessage['url'];
  headers: IncomingMessage['headers'];
  /** Its connection; `encrypted` only on an https one. */
  socket: { remoteAddress?: string; encrypted?: boolean };
}

/** The parts of the answer the request-start hook watches. */
interface Answer {
  statusCode: number;
  once: (event: 'close', listener: () => void) => unknown;
}

/**
 * Decides who the visitor is (ADR 0037) and writes the answer over the request's
 * `X-Forwarded-For`, `-Proto` and `-Host` as one clean value each. Every later reader then sees
 * only that answer: the `/api` forwarding and web's own server-side calls hand it to the api, and
 * web reads the scheme and address from it (cookie name, public-address check). A visitor's own
 * `X-Forwarded-Port` is dropped, so Next.js fills in its own.
 */
function handOverVisitor(request: StartedRequest, trusts: TrustsProxy): void {
  const { ip, scheme, host } = decideVisitor(
    {
      peer: request.socket.remoteAddress,
      encrypted: request.socket.encrypted === true,
      headers: request.headers,
    },
    trusts,
  );
  const { headers } = request;
  delete headers['x-forwarded-port'];
  headers['x-forwarded-proto'] = scheme;
  headers['x-forwarded-for'] = ip;
  if (host === undefined) delete headers['x-forwarded-host'];
  else headers['x-forwarded-host'] = host;
}

/**
 * Requests the api, Next.js's own files or an image answer: the api logs `/api` itself, and the
 * rest would only repeat a page's line.
 */
const unlogged = /^\/(?:api(?:\/|$)|_next\/)|\.(?:avif|gif|ico|jpe?g|png|svg|webp)$/i;

/**
 * Writes the line a served page gets when its answer ends (ADR 0130): its method, path without the
 * part after `?`, status and duration, under the request's id. Never the full address or the body.
 */
function logPage(request: StartedRequest, answer: Answer, requestId: string, log: WebLog): void {
  const path = pathOf(request.url);
  if (unlogged.test(path)) return;
  const took = stopwatch();
  answer.once('close', () => {
    log('info', 'Request', 'Request ended', {
      requestId,
      method: request.method ?? '',
      path,
      status: answer.statusCode,
      durationMs: took(),
    });
  });
}

/**
 * Web's request-start hook, run on every incoming request before Next.js sees it: hands over the
 * visitor, gives the request a fresh request id in `X-Request-Id` (always replacing one the visitor
 * sent, so nobody outside can plant ids in the logs), and logs the page when its answer ends.
 */
export function startRequest(
  request: StartedRequest,
  answer: Answer,
  trusts: TrustsProxy,
  log: WebLog,
): void {
  handOverVisitor(request, trusts);
  const requestId = randomUUID();
  request.headers[requestIdHeader] = requestId;
  logPage(request, answer, requestId, log);
}

/**
 * Runs {@link startRequest} on every request. Route handlers never see the socket, so this hooks
 * Node's own request-start event, which fires before Next.js sees the request. Next.js only fills
 * the forwarded headers when they are missing. Requests accepted before this runs at boot keep
 * Next.js's behaviour.
 */
export function watchRequests(trusts: TrustsProxy, log: WebLog): void {
  subscribe('http.server.request.start', (message) => {
    const { request, response } = message as { request: IncomingMessage; response: ServerResponse };
    startRequest(request, response, trusts, log);
  });
}
