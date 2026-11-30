import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { errorCodeTable } from '../api-pattern/error-codes.js';
import { readOnce } from '../api-pattern/raw-file.js';

/** One file of the docs page, ready to send. */
export interface DocsFile {
  readonly contentType: string;
  readonly body: Buffer;
}

/** Our own page, script and styles, shipped beside `dist/` (one of the api package's `files`). */
const pageFolder = new URL('../../docs-page/', import.meta.url);

const html = 'text/html; charset=utf-8';
const css = 'text/css; charset=utf-8';
const javascript = 'text/javascript; charset=utf-8';
const json = 'application/json; charset=utf-8';
const svg = 'image/svg+xml';

/**
 * Scalar's one-file browser bundle. The build copies it beside this module (the image carries no
 * Scalar package, only that file); in development and tests it comes straight from the package.
 */
function scalarBundle(): Buffer {
  const builtCopy = new URL('./scalar.js', import.meta.url);
  if (existsSync(builtCopy)) return readFileSync(builtCopy);
  const entry = createRequire(import.meta.url).resolve('@scalar/api-reference');
  return readFileSync(new URL('./browser/standalone.js', pathToFileURL(entry)));
}

/** The error code table as the refusal card reads it: each code's status and meaning. */
function errorCodesJson(): Buffer {
  const table = Object.fromEntries(
    errorCodeTable().map(({ code, status, meaning }) => [code, { status, meaning }]),
  );
  return Buffer.from(JSON.stringify(table));
}

/** A file served as `contentType`, read once (the files never change while the api runs). */
function served(contentType: string, source: URL | (() => Buffer)): () => DocsFile {
  const body = readOnce(source);
  return () => ({ contentType, body: body() });
}

const page = (name: string) => new URL(name, pageFolder);

/** How each file the page loads is read, by its name under `/api/docs/`. */
const files = {
  'docs.css': served(css, page('docs.css')),
  'docs.js': served(javascript, page('docs.js')),
  'icon.svg': served(svg, page('icon.svg')),
  'scalar.js': served(javascript, scalarBundle),
  'error-codes.json': served(json, errorCodesJson),
};

/** The name of a file the docs page loads, as it appears under `/api/docs/`. */
export const DocsFileName = z.enum(
  Object.keys(files) as [keyof typeof files, ...(keyof typeof files)[]],
);
export type DocsFileName = z.infer<typeof DocsFileName>;

/** The docs page itself. */
export const docsPage = served(html, page('index.html'));

/** One of the page's files by its name. */
export function docsFile(name: DocsFileName): DocsFile {
  return files[name]();
}
