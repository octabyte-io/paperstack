// `pnpm api:types`: regenerates the api's OpenAPI documents (the full `apps/api/openapi.json` and the
// public `apps/api/openapi.public.json`), its event catalogue (`apps/api/event-catalogue.json`), all
// written by the api build, web's schema types made from the full document, and the api-client's
// generated files made from the public one (its operation types, route table and event catalogue), never
// from the full document, and the Plugin SDK's list of the events sent, made from the event catalogue.
// Needs no database or running service.
// `--check` (run by `pnpm check`) also fails when any committed file was out of date.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import openapiTS, { astToString, COMMENT_HEADER, type OpenAPITSOptions } from 'openapi-typescript';
import ts from 'typescript';

import { apiClientEvents } from './api-client-events.ts';
import { apiClientRoutes } from './api-client-routes.ts';
import { sdkSentEvents } from './sdk-sent-events.ts';
import { publicOpenApiFile } from './repo.ts';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const openApiFile = new URL('../apps/api/openapi.json', import.meta.url);
const eventCatalogueFile = new URL('../apps/api/event-catalogue.json', import.meta.url);
const schemaFile = new URL('../apps/web/src/lib/api/schema.gen.d.ts', import.meta.url);
const clientOperationsFile = new URL(
  '../packages/api-client/src/operations.gen.ts',
  import.meta.url,
);
const clientRoutesFile = new URL('../packages/api-client/src/routes.gen.ts', import.meta.url);
const clientEventsFile = new URL('../packages/api-client/src/events.gen.ts', import.meta.url);
const sdkSentEventsFile = new URL(
  '../packages/plugin-sdk/src/manifest/sent-events.gen.ts',
  import.meta.url,
);
const apiPackageFile = new URL('../apps/api/package.json', import.meta.url);
const generatedFiles = [
  openApiFile,
  publicOpenApiFile,
  eventCatalogueFile,
  schemaFile,
  clientOperationsFile,
  clientRoutesFile,
  clientEventsFile,
  sdkSentEventsFile,
];

function read(file: URL): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

const before = generatedFiles.map(read);

const build = spawnSync('pnpm', ['--filter', '@paperstack/api', 'build'], {
  cwd: rootDir,
  stdio: 'inherit',
});
if (build.status !== 0) process.exit(build.status ?? 1);

/** Writes `text` only when it changed, so tools reading the sources meanwhile never see a half-written file. */
function writeWhenChanged(file: URL, text: string): void {
  if (read(file) !== text) writeFileSync(file, text);
}

const typesOf = async (document: URL, options: OpenAPITSOptions = {}) =>
  COMMENT_HEADER + astToString(await openapiTS(document, options));

/**
 * The api-client's file parts: a binary part of a multipart body is a `File` (so an upload always
 * has a name and size), not the `string` openapi-typescript writes. Binary answers stay as they are.
 */
const uploadedFilesAreFiles: OpenAPITSOptions['transform'] = (schema, { path = '' }) =>
  schema.format === 'binary' && path.includes('/requestBody/content/multipart~1form-data/')
    ? ts.factory.createTypeReferenceNode('File')
    : undefined;

writeWhenChanged(schemaFile, await typesOf(openApiFile));
writeWhenChanged(
  clientOperationsFile,
  await typesOf(publicOpenApiFile, { transform: uploadedFilesAreFiles }),
);
const publicDocument: unknown = JSON.parse(readFileSync(publicOpenApiFile, 'utf8'));
writeWhenChanged(
  clientRoutesFile,
  apiClientRoutes(publicDocument as Parameters<typeof apiClientRoutes>[0]),
);
writeWhenChanged(
  clientEventsFile,
  apiClientEvents(publicDocument as Parameters<typeof apiClientEvents>[0]),
);

writeWhenChanged(
  sdkSentEventsFile,
  sdkSentEvents(
    JSON.parse(readFileSync(eventCatalogueFile, 'utf8')) as Parameters<typeof sdkSentEvents>[0],
    (JSON.parse(readFileSync(apiPackageFile, 'utf8')) as { version: string }).version,
  ),
);

const stale = generatedFiles.filter((file, index) => read(file) !== before[index]);
if (process.argv.includes('--check') && stale.length > 0) {
  const names = stale.map((file) => fileURLToPath(file).slice(rootDir.length)).join(', ');
  console.error(`Generated API files were out of date and are now regenerated: ${names}.`);
  console.error('Commit them along with the api change.');
  process.exit(1);
}
