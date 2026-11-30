import { Body, Controller, Delete, Get, HttpStatus, Param, Put } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { LevelTooLowResponse } from '../sight/level-too-low.js';
import {
  DocumentAccess,
  DocumentLimitedInput,
  DocumentPersonInput,
} from './document-access.schemas.js';
import { DocumentAccessService } from './document-access.service.js';
import { DocumentNotFoundResponse } from './document-not-found.js';

const UserNotFoundResponse = () =>
  ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such document the caller can see (document_not_found), or no such user in the caller's organization, or a malformed id (user_not_found)",
    content: problemContent,
  });

const PersonConflictResponse = (also = '') =>
  ApiResponse({
    status: HttpStatus.CONFLICT,
    description: `The document follows its folder (document_not_limited), or the user is the Owner or an Admin, who always have every level (always_every_level)${also}`,
    content: problemContent,
  });

const PersonUnfitResponse = () =>
  ApiResponse({
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    description:
      "The user can't see the document's folder (not_in_folder), or the level is above what their role allows (level_above_folder)",
    content: problemContent,
  });

// No Zod schema on the ids, on purpose: a malformed id must answer 404 like an unknown one (not
// 400), so ids can't be probed. The service checks their format.

/**
 * Who has access to a single document of the caller's organization (see the ADR on a document's
 * access only narrowing its folder's), for people with Manage access on it: on its folder while it
 * follows its folder, the lowest of role, folder level and document level once it is limited. A
 * document the caller can't see answers exactly like one that doesn't exist; one they can see below
 * Manage access answers `403 level_too_low`. Each change takes effect on everyone's next request
 * and answers the document's access after it; each change records its audit entry, and one that
 * changes nothing records nothing.
 */
@Controller('v1/documents/:id/access')
export class DocumentAccessController {
  constructor(private readonly access: DocumentAccessService) {}

  @Get()
  @Endpoint({
    id: 'getDocumentAccess',
    summary: 'Get who has access to a document',
    area: 'Access',
    description:
      'Whether the document is limited, its people with access, and who can see its folder with the most each may get on it.',
  })
  @Needs('documents.manageAccess')
  @Responds(DocumentAccess)
  @DocumentNotFoundResponse()
  @LevelTooLowResponse()
  read(@SignedIn() signedIn: SignedInContext, @Param('id') id: string): Promise<DocumentAccess> {
    return this.access.read(signedIn, id);
  }

  @Put('limited')
  @Endpoint({
    id: 'setDocumentAccessLimited',
    summary: 'Limit a document or have it follow its folder',
    area: 'Access',
    description:
      'Limits the document to the people sent (`limited: true`, none when left out), each checked as when named one at a time, or has it follow its folder again (`false`), deleting its list.',
  })
  @Needs('documents.manageAccess')
  @Records('document.access_limited', 'document.access_followed', 'document.person_added')
  @Responds(DocumentAccess)
  @UserNotFoundResponse()
  @LevelTooLowResponse()
  @PersonConflictResponse()
  @PersonUnfitResponse()
  setLimited(
    @SignedIn() signedIn: SignedInContext,
    @Param('id') id: string,
    @Body({ schema: DocumentLimitedInput }) input: DocumentLimitedInput,
  ): Promise<DocumentAccess> {
    return this.access.setLimited(signedIn, id, input);
  }

  @Put('people/:userId')
  @Endpoint({
    id: 'setDocumentAccessPerson',
    summary: 'Give someone access to a document or change their level',
    area: 'Access',
    description:
      "Names a Member or Viewer who can see the document's folder on the limited document, at a level up to what their folder level and role give them, or changes the level of someone named there.",
  })
  @Needs('documents.manageAccess')
  @Records('document.person_added', 'document.level_changed')
  @Responds(DocumentAccess)
  @UserNotFoundResponse()
  @LevelTooLowResponse()
  @PersonConflictResponse(', or the user is deactivated and not already on it (user_deactivated)')
  @PersonUnfitResponse()
  setPerson(
    @SignedIn() signedIn: SignedInContext,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body({ schema: DocumentPersonInput }) input: DocumentPersonInput,
  ): Promise<DocumentAccess> {
    return this.access.setPerson(signedIn, id, userId, input);
  }

  @Delete('people/:userId')
  @Endpoint({
    id: 'removeDocumentAccessPerson',
    summary: "Take someone off a document's access",
    area: 'Access',
    description:
      "Takes a user off the limited document's people with access; nothing changes when they aren't on it.",
  })
  @Needs('documents.manageAccess')
  @Records('document.person_removed')
  @Responds(DocumentAccess)
  @UserNotFoundResponse()
  @LevelTooLowResponse()
  @PersonConflictResponse()
  removePerson(
    @SignedIn() signedIn: SignedInContext,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ): Promise<DocumentAccess> {
    return this.access.removePerson(signedIn, id, userId);
  }
}
