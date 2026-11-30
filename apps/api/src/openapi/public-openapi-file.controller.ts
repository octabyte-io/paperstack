import { Controller, Get, Res } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { documentHeaders, type FileResponse, readOnce } from '../api-pattern/raw-file.js';
import { Public } from '../sessions/signed-in.js';

/**
 * The public document file built at release time and shipped beside `dist/` (one of the api
 * package's `files`), served as it is and never rebuilt here. Read on the first call, so building
 * the document itself never needs the file.
 */
const publicFile = readOnce(new URL('../../openapi.public.json', import.meta.url));

@Public()
@InternalEndpoint('The document that lists the public endpoints, not one of them.')
@Controller('v1/openapi.json')
export class PublicOpenApiFileController {
  @Get()
  @Endpoint({
    id: 'getOpenApiDocument',
    summary: 'Get the public OpenAPI document',
    description:
      "The public OpenAPI 3.1 document of this install's version, byte for byte the file built at release time, for client generators and other tools. Open without signing in; a cookie or `Authorization` header is ignored. Answers with an ETag, so a tool may ask again with `If-None-Match` and get `304`.",
  })
  @ApiOkResponse({
    description: 'The public OpenAPI document.',
    content: { 'application/json': { schema: { type: 'object' } } },
  })
  serve(@Res() response: FileResponse): void {
    // Express adds the ETag, and answers 304 when the caller's `If-None-Match` still matches.
    response
      .set({ ...documentHeaders, 'content-type': 'application/json; charset=utf-8' })
      .send(publicFile());
  }
}
