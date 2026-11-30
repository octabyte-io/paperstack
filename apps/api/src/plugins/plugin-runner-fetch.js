// The `fetch` a plugin's `ctx.api` sends its calls with, over Node's own `http` and `https`. A
// plugin's process runs with `--jitless` (see the own-process runner), where Node has no
// WebAssembly, and the global `fetch` needs it to read answers. Plain JavaScript, like the runner.
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';

/** Answers with no body, whatever the server sends. */
const bodiless = new Set([101, 204, 205, 304]);

/**
 * Sends `request` and resolves to its answer, as the global `fetch` would: the body streamed both
 * ways, and the request's signal stopping it.
 * @param {Request} request
 * @returns {Promise<Response>}
 */
export function nodeFetch(request) {
  const url = new globalThis.URL(request.url);
  const send = url.protocol === 'https:' ? https.request : http.request;
  /** @type {Record<string, string>} */
  const headers = {};
  request.headers.forEach((value, name) => {
    headers[name] = value;
  });
  return new Promise((resolve, reject) => {
    const outgoing = send(url, { method: request.method, headers, signal: request.signal });
    outgoing.on('error', reject);
    outgoing.on('response', (incoming) => {
      const answer = new globalThis.Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        for (const item of Array.isArray(value) ? value : [value ?? '']) answer.append(name, item);
      }
      const status = incoming.statusCode ?? 500;
      const body = bodiless.has(status)
        ? null
        : /** @type {ReadableStream<Uint8Array>} */ (Readable.toWeb(incoming));
      if (body === null) incoming.resume();
      resolve(
        new globalThis.Response(body, {
          status,
          statusText: incoming.statusMessage,
          headers: answer,
        }),
      );
    });
    if (request.body === null) {
      outgoing.end();
    } else {
      const sent = Readable.fromWeb(
        /** @type {import('node:stream/web').ReadableStream} */ (request.body),
      );
      sent.on('error', (error) => {
        outgoing.destroy(error);
      });
      sent.pipe(outgoing);
    }
  });
}
