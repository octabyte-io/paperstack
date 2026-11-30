import { Controller, Get, Param, type PipeTransform, Res } from '@nestjs/common';
import { ApiOkResponse, ApiParam } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { ProblemException } from '../api-pattern/problem.js';
import { documentHeaders, type FileResponse } from '../api-pattern/raw-file.js';
import { Public } from '../sessions/signed-in.js';
import { type DocsFile, docsFile, DocsFileName, docsPage } from './api-docs-files.js';

/**
 * Only files from the install itself, no frame around the page, and nothing posted anywhere. Inline
 * styles are allowed because Scalar adds its own style sheet as a `<style>` element.
 */
const contentPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * Checks the file name against the page's own files. Not the global validation pipe: a name the
 * page doesn't have answers `404 not_found`, like any address with nothing there, not a 400.
 */
class KnownFile implements PipeTransform<unknown, DocsFileName> {
  transform(name: unknown): DocsFileName {
    const known = DocsFileName.safeParse(name);
    if (!known.success) {
      throw new ProblemException(404, 'not_found', 'The API docs page has no such file.');
    }
    return known.data;
  }
}

/** Sends a file of the page with its headers; Express adds the ETag. */
function send(response: FileResponse, file: DocsFile): void {
  response
    .set({
      ...documentHeaders,
      'content-security-policy': contentPolicy,
      'content-type': file.contentType,
    })
    .send(file.body);
}

@Public()
@InternalEndpoint('The docs page people read in a browser, not an endpoint a script calls.')
@Controller('docs')
export class ApiDocsController {
  @Get()
  @Endpoint({
    id: 'getApiDocsPage',
    summary: 'Get the API docs page',
    description:
      "The API docs page of this install: the public OpenAPI document drawn by Scalar under PaperStack's bar, where a person pastes an access token to try the endpoints. Open without signing in; a cookie or `Authorization` header is ignored.",
  })
  @ApiOkResponse({
    description: 'The page.',
    content: { 'text/html': { schema: { type: 'string' } } },
  })
  page(@Res() response: FileResponse): void {
    send(response, docsPage());
  }

  @Get(':file')
  @Endpoint({
    id: 'getApiDocsFile',
    summary: 'Get a file of the API docs page',
    description:
      'A script, style sheet or the error code table the API docs page loads, all from the install itself. Any other name answers `404 not_found`.',
  })
  @ApiParam({ name: 'file', enum: DocsFileName.options })
  @ApiOkResponse({ description: 'The file.' })
  file(@Param('file', KnownFile) name: DocsFileName, @Res() response: FileResponse): void {
    send(response, docsFile(name));
  }
}
