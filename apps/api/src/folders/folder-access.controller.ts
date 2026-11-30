import { Body, Controller, Delete, Get, HttpStatus, Param, Put } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { Endpoint } from '../api-pattern/endpoint.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { LevelTooLowResponse } from '../sight/level-too-low.js';
import { FolderNotFoundResponse } from './folder-not-found.js';
import { FolderAccess, LimitedInput, PersonLevelInput } from './folder-access.schemas.js';
import { FolderAccessService } from './folder-access.service.js';

const UserNotFoundResponse = () =>
  ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such folder the caller can see (folder_not_found), or no such user in the caller's organization, or a malformed id (user_not_found)",
    content: problemContent,
  });

const AlwaysEveryLevelResponse = (also = '') =>
  ApiResponse({
    status: HttpStatus.CONFLICT,
    description: `The user is the Owner or an Admin, who always have every level (always_every_level)${also}`,
    content: problemContent,
  });

// No Zod schema on the ids, on purpose: a malformed id must answer 404 like an unknown one (not
// 400), so ids can't be probed. The service checks their format.

/**
 * Who has access to a folder of the caller's organization (see the ADR on folder access being
 * decided in one place), for people with Manage access on it: named there or followed from a folder
 * above (the Owner and Admins always have it). A folder the caller can't see answers exactly like
 * one that doesn't exist; one they can see below Manage access answers `403 level_too_low`. Each
 * change takes effect on everyone's next request, and answers the folder's access after it, and
 * records what it changed in the audit log, with each person it takes off the lists inside as an
 * entry it started.
 */
@Controller('v1/folders/:id/access')
export class FolderAccessController {
  constructor(private readonly access: FolderAccessService) {}

  @Get()
  @Endpoint({
    id: 'getFolderAccess',
    summary: 'Get who has access to a folder',
    area: 'Access',
    description:
      'Whether the folder is limited, its people with access and who could be named on it.',
  })
  @Needs('folders.manageAccess')
  @Responds(FolderAccess)
  @FolderNotFoundResponse()
  @LevelTooLowResponse()
  read(@SignedIn() signedIn: SignedInContext, @Param('id') id: string): Promise<FolderAccess> {
    return this.access.read(signedIn, id);
  }

  @Put('limited')
  @Endpoint({
    id: 'setFolderAccessLimited',
    summary: 'Limit or open a folder',
    area: 'Access',
    description:
      'Limits the folder to its people with access (`true`), or opens it to everyone who can see the folder it sits in (`false`). Its people with access are kept either way. Limiting takes the people who no longer see it off the lists of the folders and limited documents inside; opening leaves those alone.',
  })
  @Needs('folders.manageAccess')
  @Records('folder.limited', 'folder.opened', 'folder.person_removed', 'document.person_removed')
  @Responds(FolderAccess)
  @FolderNotFoundResponse()
  @LevelTooLowResponse()
  setLimited(
    @SignedIn() signedIn: SignedInContext,
    @Param('id') id: string,
    @Body({ schema: LimitedInput }) input: LimitedInput,
  ): Promise<FolderAccess> {
    return this.access.setLimited(signedIn, id, input.limited);
  }

  @Put('people/:userId')
  @Endpoint({
    id: 'setFolderAccessPerson',
    summary: 'Give someone access to a folder or change their level',
    area: 'Access',
    description:
      "Names an active Member or Viewer of the organization who can see the folder it sits in on the folder at any level, or changes the level of someone named there. On an open folder this gives them a level of their own there, leaving it open. A level above the person's role is saved as sent: their role caps it on every request.",
  })
  @Needs('folders.manageAccess')
  @Records('folder.person_added', 'folder.level_changed')
  @Responds(FolderAccess)
  @UserNotFoundResponse()
  @LevelTooLowResponse()
  @AlwaysEveryLevelResponse(
    ", the user can't see the folder it sits in (cannot_see_parent), or the user is deactivated and not already on it (user_deactivated)",
  )
  setPerson(
    @SignedIn() signedIn: SignedInContext,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body({ schema: PersonLevelInput }) input: PersonLevelInput,
  ): Promise<FolderAccess> {
    return this.access.setPerson(signedIn, id, userId, input);
  }

  @Delete('people/:userId')
  @Endpoint({
    id: 'removeFolderAccessPerson',
    summary: "Take someone off a folder's access",
    area: 'Access',
    description:
      "Takes a user off the folder's people with access, and off every folder and limited document inside it; nothing changes when they aren't on it.",
  })
  @Needs('folders.manageAccess')
  @Records('folder.person_removed', 'document.person_removed')
  @Responds(FolderAccess)
  @UserNotFoundResponse()
  @LevelTooLowResponse()
  @AlwaysEveryLevelResponse()
  removePerson(
    @SignedIn() signedIn: SignedInContext,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ): Promise<FolderAccess> {
    return this.access.removePerson(signedIn, id, userId);
  }
}
