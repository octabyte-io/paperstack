import { readFileSync } from 'node:fs';

/**
 * The safety and caching headers of a file the api serves from its own install (the public OpenAPI
 * document, the API docs page and its files). `no-cache` lets a caller keep a copy but ask again
 * each time, with the ETag Express adds. No CORS header, so no other site can read them.
 */
export const documentHeaders = {
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-cache',
};

/** The part of Express's response a raw-file handler (`@Res()`) uses; Express adds the ETag. */
export interface FileResponse {
  set(headers: Record<string, string>): FileResponse;
  send(body: Buffer): unknown;
}

/**
 * A file shipped with the install, read on the first call and kept: such files never change while
 * the api runs, and nothing is read until something asks for it.
 */
export function readOnce(file: URL | (() => Buffer)): () => Buffer {
  let body: Buffer | undefined;
  return () => (body ??= typeof file === 'function' ? file() : readFileSync(file));
}
