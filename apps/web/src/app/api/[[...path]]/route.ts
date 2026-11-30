import { type IncomingMessage, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { settings } from '@/settings';
import { forgetSharedMe } from '@/shared-me';

// The api owns all of /api (one address, see ADR 0001): every request under it is forwarded to
// API_INTERNAL_URL, read at runtime so one built image works in any setup.
//
// Forwarded with node:http, not fetch, so the request and answer pass through as they are (ADR
// 0008): fetch adds `Cache-Control: no-cache` to any request carrying `If-None-Match`, so the api
// could never answer 304, and it decodes an encoded answer.

// Hop-by-hop headers belong to one connection and are not forwarded. `content-length` is kept
// so the api can refuse a too-big upload before reading it (ADR 0008).
const requestHeadersToDrop = [
  'host',
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'expect',
];
const responseHeadersToDrop = ['transfer-encoding', 'connection', 'keep-alive'];
// Methods that never change anything.
const readOnly = new Set(['GET', 'HEAD', 'OPTIONS']);
// Answers that never carry a body, whatever their headers say.
const bodilessStatuses = new Set([204, 205, 304]);

/**
 * Sends one request to the api, streaming its body (never held in memory), and resolves with the
 * api's answer once its headers arrive. Aborting `signal` drops the api request, so the api sees
 * the close and can release what it was sending.
 */
function send(
  target: URL,
  method: string,
  headers: Headers,
  body: ReadableStream<Uint8Array> | null,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  const request = target.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const outgoing = request(target, { method, headers: Object.fromEntries(headers), signal });
    outgoing.on('response', resolve).on('error', reject);
    if (body) {
      // A failed body destroys `outgoing`, whose own error rejects above.
      pipeline(Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]), outgoing).catch(
        () => undefined,
      );
    } else outgoing.end();
  });
}

async function forward(request: Request): Promise<Response> {
  // The raw URL keeps the query exactly as sent (`nextUrl` re-encodes it).
  const { pathname, search } = new URL(request.url);
  const target = new URL(pathname + search, settings().API_INTERNAL_URL);
  // The incoming request already carries the one clean x-forwarded-for, -proto and -host web
  // decided at the door, and the request's own x-request-id (see request-start.ts), so the api
  // learns the visitor's address, scheme and host from them and logs under the same id.
  const headers = new Headers(request.headers);
  for (const name of requestHeadersToDrop) headers.delete(name);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';

  let answer: IncomingMessage;
  try {
    answer = await send(
      target,
      request.method,
      headers,
      hasBody ? request.body : null,
      request.signal,
    );
  } catch {
    return Response.json({ message: 'The api could not be reached.' }, { status: 502 });
  }
  // A change may end a session or change someone's role or what they see: pages ask again who is
  // signed in.
  if (!readOnly.has(request.method)) forgetSharedMe();

  // Every header as the api sent it, each `set-cookie` on its own. An encoded answer stays encoded,
  // with its Content-Length; an unencoded one keeps its length, so a download shows its size and a
  // cut one is marked failed.
  const responseHeaders = new Headers();
  for (let i = 0; i + 1 < answer.rawHeaders.length; i += 2) {
    responseHeaders.append(answer.rawHeaders[i] ?? '', answer.rawHeaders[i + 1] ?? '');
  }
  for (const name of responseHeadersToDrop) responseHeaders.delete(name);
  const status = answer.statusCode ?? 502;
  const bodiless = request.method === 'HEAD' || bodilessStatuses.has(status);
  if (bodiless) answer.resume();
  return new Response(bodiless ? null : (Readable.toWeb(answer) as ReadableStream<Uint8Array>), {
    status,
    statusText: answer.statusMessage,
    headers: responseHeaders,
  });
}

export {
  forward as GET,
  forward as POST,
  forward as PUT,
  forward as PATCH,
  forward as DELETE,
  forward as HEAD,
  forward as OPTIONS,
};
