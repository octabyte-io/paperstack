import { Controller, Get, Query } from '@nestjs/common';
import { Responds } from '../api-pattern/responds.js';
import { Endpoint } from '../api-pattern/endpoint.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { DuplicateFinder } from './duplicate-finder.js';
import { UploadLimit } from './upload-limit.js';
import { Duplicates, DuplicatesQuery, UploadLimits } from './uploads.schemas.js';

/** What uploads may hold, and whether a file is already kept. */
@Controller('v1/uploads')
export class UploadsController {
  constructor(
    private readonly limit: UploadLimit,
    private readonly duplicates: DuplicateFinder,
  ) {}

  @Get('limits')
  @Endpoint({
    id: 'getUploadLimits',
    summary: 'Get the upload limits',
    area: 'Documents',
    description:
      'Says the largest file one upload may hold, and the types it may be. Check it before uploading.',
  })
  @Needs('documents.view')
  @Responds(UploadLimits)
  limits(): UploadLimits {
    return this.limit.forClients();
  }

  @Get('duplicates')
  @Endpoint({
    id: 'findDuplicateDocuments',
    summary: 'Find documents keeping the same file',
    area: 'Documents',
    description:
      'Says whether the organization already keeps a file with these bytes (its SHA-256), in any version of any document the person sees, trashed ones included; an empty list means no duplicate (or only copies hidden from the person). Changes nothing.',
  })
  @Needs('documents.upload')
  @Responds(Duplicates)
  async findDuplicates(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: DuplicatesQuery }) query: DuplicatesQuery,
  ): Promise<Duplicates> {
    return { duplicateOf: await this.duplicates.find(signedIn, query.sha256) };
  }
}
