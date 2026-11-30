import { Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { Endpoint } from '../api-pattern/endpoint.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { DocumentNotFoundResponse } from '../documents/document-not-found.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { LevelTooLowResponse } from '../sight/level-too-low.js';
import { TrashListQuery, TrashPage } from './trash.schemas.js';
import { TrashService } from './trash.service.js';

/** The organization's trash: documents moved there, until restored or deleted for good. */
@Controller('v1/trash')
export class TrashController {
  constructor(private readonly trash: TrashService) {}

  @Get()
  @Endpoint({
    id: 'listTrash',
    summary: 'List the trash',
    area: 'Trash',
    description:
      "Lists the organization's trash, newest-trashed first, a page at a time: send the previous page's `nextCursor` as `cursor` for the next one. Shows only documents whose folder the caller can see as it is now, and those left to the Owner and Admins only to them.",
  })
  @Needs('documents.delete')
  @Responds(TrashPage)
  list(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: TrashListQuery }) query: TrashListQuery,
  ): Promise<TrashPage> {
    return this.trash.list(signedIn, query);
  }

  @Post(':id/restore')
  @Endpoint({
    id: 'restoreDocument',
    summary: 'Restore a document from the trash',
    area: 'Trash',
    description:
      "Restores a document from the trash, just as it was, to its old place in the documents list: in its folder with that folder's access, or at the top once its folder is gone.",
  })
  @Needs('documents.delete')
  @Records('document.restored')
  @RespondsNoContent()
  @DocumentNotFoundResponse("in the caller's organization's trash")
  @LevelTooLowResponse()
  restore(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<void> {
    return this.trash.restore(signedIn, id);
  }

  @Delete(':id')
  @Endpoint({
    id: 'deleteDocumentForGood',
    summary: 'Delete a document for good',
    area: 'Trash',
    description: 'Deletes a document in the trash for good, with its stored files.',
  })
  @Needs('trash.deleteForGood')
  @Records('document.deleted_for_good')
  @RespondsNoContent()
  @DocumentNotFoundResponse("in the caller's organization's trash")
  deleteForGood(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose, as for restore: a malformed id answers 404 like an unknown one.
    @Param('id') id: string,
  ): Promise<void> {
    return this.trash.deleteForGood(signedIn, id);
  }

  @Delete()
  @Endpoint({
    id: 'emptyTrash',
    summary: 'Empty the trash',
    area: 'Trash',
    description:
      'Empties the trash: deletes for good everything in it right now, with the stored files.',
  })
  @Needs('trash.deleteForGood')
  @Records('trash.emptied', 'document.deleted_for_good')
  @RespondsNoContent()
  empty(@SignedIn() signedIn: SignedInContext): Promise<void> {
    return this.trash.empty(signedIn);
  }
}
