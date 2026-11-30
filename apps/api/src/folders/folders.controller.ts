import { Body, Controller, Delete, Get, HttpStatus, Param, Patch, Post, Res } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { folderDepthMax } from '@paperstack/limits';
import { Endpoint } from '../api-pattern/endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import type { HeaderResponse } from '../api-pattern/stream-stored-file.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { LevelTooLowResponse } from '../sight/level-too-low.js';
import { FolderNotFoundResponse } from './folder-not-found.js';
import { CreateFolderInput, Folder, FolderList, UpdateFolderInput } from './folders.schemas.js';
import { FoldersService } from './folders.service.js';
import { MorePeopleWouldSeeResponse } from './move-access.js';

/** Folders of the caller's organization. */
@Controller('v1/folders')
export class FoldersController {
  constructor(private readonly folders: FoldersService) {}

  @Get()
  @Endpoint({
    id: 'listFolders',
    summary: 'List folders',
    area: 'Folders',
    description:
      'Lists every folder of the organization at once, flat and sorted by name ignoring case; build the tree from the `parentId`s. `nextCursor` is always `null` for now. Also says how many documents sit at the top, in no folder.',
  })
  @Needs('documents.view')
  @Responds(FolderList)
  list(@SignedIn() signedIn: SignedInContext): Promise<FolderList> {
    return this.folders.list(signedIn);
  }

  @Post()
  @Endpoint({
    id: 'createFolder',
    summary: 'Create a folder',
    area: 'Folders',
    description:
      'Makes a folder at the top (`parentId` `null`) or inside another folder, which needs Edit in the parent (the Default level at the top). The new folder names nobody: it follows its parent.',
  })
  @Needs('folders.manage')
  @Records('folder.created')
  @Responds(Folder, HttpStatus.CREATED)
  @FolderNotFoundResponse('parent folder')
  @LevelTooLowResponse()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: `A folder with that name, ignoring case, is already in that place (folder_name_taken, with folder), or the new folder would be more than ${String(folderDepthMax)} levels deep (folder_too_deep)`,
    content: problemContent,
  })
  async create(
    @SignedIn() signedIn: SignedInContext,
    @Body({ schema: CreateFolderInput }) input: CreateFolderInput,
    @Res({ passthrough: true }) response: HeaderResponse,
  ): Promise<Folder> {
    const folder = await this.folders.create(signedIn, input);
    response.setHeader('location', `/api/v1/folders/${folder.id}`);
    return folder;
  }

  @Patch(':id')
  @Endpoint({
    id: 'updateFolder',
    summary: 'Rename or move a folder',
    area: 'Folders',
    description:
      "Renames and/or moves one of the organization's folders: send only the fields that change; `{}` changes nothing. Changing only the case of its own name is fine. A new `parentId` moves the folder with everything in it (`null` moves it to the top). Renaming needs Edit in the folder it sits in; moving needs Delete on the folder and Edit in the new parent (the Default level at the top).",
  })
  @Needs('folders.manage')
  @Records('folder.renamed', 'folder.moved', 'folder.person_removed', 'document.person_removed')
  @Responds(Folder)
  @FolderNotFoundResponse('folder or new parent folder')
  @MorePeopleWouldSeeResponse()
  @LevelTooLowResponse()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: `Another folder in the (new) place has that name, ignoring case (folder_name_taken, with folder); the new parent is the folder itself or inside it (folder_inside_itself); the moved folder and everything in it would reach past ${String(folderDepthMax)} levels (folder_too_deep); or the move would take people off limited documents inside they could see, so send it again with trimAccess to move anyway (people_would_lose_access, with losingAccess)`,
    content: problemContent,
  })
  update(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Body({ schema: UpdateFolderInput }) input: UpdateFolderInput,
  ): Promise<Folder> {
    return this.folders.update(signedIn, id, input);
  }

  @Delete(':id')
  @Endpoint({
    id: 'deleteFolder',
    summary: 'Delete a folder',
    area: 'Folders',
    description:
      "Deletes one of the organization's folders with every folder inside it, and moves every document inside it, at any depth, to the trash. Documents trashed this way restore at the top. Needs Delete on the folder and on every folder inside it, and to see everything inside it.",
  })
  @Needs('folders.delete')
  @Records('folder.deleted', 'document.trashed')
  @RespondsNoContent()
  @FolderNotFoundResponse()
  @LevelTooLowResponse()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      "The folder holds a folder or a limited document the person can't see (folder_holds_hidden); never for the Owner and Admins, who see everything",
    content: problemContent,
  })
  delete(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose, as for update: a malformed id answers 404 like an unknown one.
    @Param('id') id: string,
  ): Promise<void> {
    return this.folders.delete(signedIn, id);
  }
}
