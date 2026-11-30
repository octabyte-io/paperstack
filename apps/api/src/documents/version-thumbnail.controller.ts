import { Controller, Get, Logger, Param, Res, type StreamableFile } from '@nestjs/common';
import { cachedPictureHeaders } from '../api-pattern/served-file-headers.js';
import { Endpoint } from '../api-pattern/endpoint.js';
import { type StoredFileResponse, streamStoredFile } from '../api-pattern/stream-stored-file.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { ThumbnailResponses } from './version-thumbnail.js';
import { VersionThumbnailService } from './version-thumbnail.service.js';

/** Versions' thumbnails: small pictures of their first page, made in the background. */
@Controller('v1/documents')
export class VersionThumbnailController {
  private readonly logger = new Logger('Documents');

  constructor(private readonly thumbnails: VersionThumbnailService) {}

  @Get(':id/versions/:number/thumbnail')
  @Endpoint({
    id: 'getDocumentVersionThumbnail',
    summary: "Get a version's thumbnail",
    area: 'Versions',
    description:
      "Sends the thumbnail of one version of a document, a WebP shown in place. A document's id plus a version number never changes what it serves, so it may be cached for good.",
  })
  @Needs('documents.view')
  @ThumbnailResponses()
  async fetch(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: a malformed id or number must answer 404 like an unknown one (not
    // 400), so they can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('number') number: string,
    @Res({ passthrough: true }) response: StoredFileResponse,
  ): Promise<StreamableFile> {
    const file = await this.thumbnails.open(signedIn, id, number);
    return streamStoredFile(response, {
      stream: file.stream,
      headers: cachedPictureHeaders('image/webp', file.size),
      describedAs: `Sending the thumbnail of version ${number} of document ${id}`,
      logger: this.logger,
    });
  }
}
