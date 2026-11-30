import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Logger,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Endpoint } from '../api-pattern/endpoint.js';
import { ApiResponse } from '@nestjs/swagger';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Records, RecordsNothing } from '../audit/records.js';
import {
  type HeaderResponse,
  type StoredFileResponse,
  streamStoredFile,
} from '../api-pattern/stream-stored-file.js';
import { DocumentFieldNotFoundResponse } from '../fields/field-not-found.js';
import { UserDeactivatedResponse } from '../fields/user-values.js';
import { FolderNotFoundResponse } from '../folders/folder-not-found.js';
import { FloodCount } from '../flood-limit/flood-limit.js';
import { Needs } from '../roles/actions.js';
import { LevelTooLowResponse } from '../sight/level-too-low.js';
import {
  BulkTagResponses,
  DocumentTagNotFoundResponse,
  TooManyTagsResponse,
} from '../tags/tag-responses.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { FileUploadBody, noFileSent, RefusedFileResponses } from '../uploads/file-upload.js';
import { UploadErrorsInterceptor } from '../uploads/upload-errors.interceptor.js';
import { DocumentTagsService } from './document-tags.service.js';
import { DocumentValuesService } from './document-values.service.js';
import {
  BulkTagInput,
  Document,
  DocumentListQuery,
  DocumentPage,
  EditDocumentInput,
  SetValueInput,
  TaggedDocuments,
  UploadQuery,
  UploadedDocument,
} from './documents.schemas.js';
import { DocumentNotFoundResponse } from './document-not-found.js';
import { DocumentsService } from './documents.service.js';
import { DownloadResponses, downloadHeaders } from './download-headers.js';
import { PreviewResponses, previewHeaders } from './stored-preview.js';
import { OptionCallRefusedResponse } from './value-calls.js';
import { UploadFolderInterceptor } from './upload-folder.interceptor.js';
import type { StoredFile } from './upload-storage.js';
import { MorePeopleWouldSeeResponse } from '../folders/move-access.js';
import { PeopleWouldLoseAccessResponse } from './move-trim.js';

/** The per-option value calls' extra not-found answer. */
const OptionNotFoundAlso = ', or no such option of the field (option_not_found)';

interface UploadRequest {
  headers: { 'content-type'?: string };
}

/** Declares the `404` of the documents list filtered by folder, tags and fields. */
const ListFilterNotFoundResponse = () =>
  ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such folder (folder_not_found), or some tags (tag_not_found, listing them as tagIds) or fields (field_not_found, listing them as fieldIds) don't exist in the caller's organization, or some users named by user field conditions (user_not_found, listing them as userIds) have no membership in it, or some options named by select field conditions (option_not_found, listing them as optionIds) are not of their field, or are malformed",
    content: problemContent,
  });

/** Documents of the caller's organization. */
@Controller('v1/documents')
export class DocumentsController {
  private readonly logger = new Logger('Documents');

  constructor(
    private readonly documents: DocumentsService,
    private readonly documentTags: DocumentTagsService,
    private readonly documentValues: DocumentValuesService,
  ) {}

  @Get()
  @Endpoint({
    id: 'listDocuments',
    summary: 'List documents',
    area: 'Documents',
    description:
      "Lists the organization's documents, newest first, a page at a time: send the previous page's `nextCursor` as `cursor` for the next one. `folder` narrows the list to the documents directly in one folder, or to those in no folder with `top`. Each `tag` (repeat it, up to 10) narrows it to the documents that have that tag too, and each `field` condition (repeat it, up to 5, and up to 10 tags and conditions together) to the documents that meet it too.",
  })
  @Needs('documents.view')
  @Responds(DocumentPage)
  @ListFilterNotFoundResponse()
  list(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: DocumentListQuery }) query: DocumentListQuery,
  ): Promise<DocumentPage> {
    return this.documents.list(signedIn, query);
  }

  @Post()
  @Endpoint({
    id: 'uploadDocument',
    summary: 'Upload a document',
    area: 'Documents',
    description:
      'Uploads one file as a new document: a `multipart/form-data` body with one part named `file`. It lands in the folder `folder` names, checked before any of the file is read, or at the top.',
  })
  @Needs('documents.upload')
  @Records('document.uploaded')
  @FloodCount('uploads')
  @UseInterceptors(UploadErrorsInterceptor, UploadFolderInterceptor, FileInterceptor('file'))
  @FileUploadBody()
  @Responds(UploadedDocument, HttpStatus.CREATED)
  @RefusedFileResponses()
  @FolderNotFoundResponse()
  @LevelTooLowResponse()
  async upload(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: UploadQuery }) query: UploadQuery,
    @UploadedFile() file: StoredFile | undefined,
    @Req() request: UploadRequest,
    @Res({ passthrough: true }) response: HeaderResponse,
  ): Promise<UploadedDocument> {
    if (!file) throw noFileSent(request.headers['content-type']);
    const document = await this.documents.create(signedIn, file, query.folder);
    response.setHeader('location', `/api/v1/documents/${document.id}`);
    return document;
  }

  @Post('tags')
  @Endpoint({
    id: 'changeTagsOnDocuments',
    summary: 'Change tags on many documents',
    area: 'Documents',
    description:
      "Adds tags to and takes tags off up to 100 documents at once (up to 50 tags), all or nothing, and answers every document in full, in the order sent. As one at a time, a tag already there (or already off) is fine, and the documents' updated time stays alone.",
  })
  @Needs('documents.edit')
  @Records('document.tags_changed_in_bulk', 'document.tag_added', 'document.tag_removed')
  @Responds(TaggedDocuments)
  @BulkTagResponses()
  @LevelTooLowResponse()
  async changeTags(
    @SignedIn() signedIn: SignedInContext,
    @Body({ schema: BulkTagInput }) input: BulkTagInput,
  ): Promise<TaggedDocuments> {
    return { items: await this.documentTags.changeMany(signedIn, input) };
  }

  @Get(':id')
  @Endpoint({
    id: 'getDocument',
    summary: 'Get a document',
    area: 'Documents',
    description: "Answers one of the organization's documents.",
  })
  @Needs('documents.view')
  @Responds(Document)
  @DocumentNotFoundResponse()
  get(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<Document> {
    return this.documents.get(signedIn, id);
  }

  @Patch(':id')
  @Endpoint({
    id: 'updateDocument',
    summary: 'Edit or move a document',
    area: 'Documents',
    description:
      "Changes a document's title, file name or description, or moves it to another folder (`folderId`, `null` for the top): send only the fields that change. An empty body changes nothing. Updated at and by move only when a title, file name or description really changes; moving to another folder does not count.",
  })
  @Needs('documents.edit')
  @Records('document.edited', 'document.moved', 'document.person_removed')
  @Responds(Document)
  @FolderNotFoundResponse('document in use (document_not_found) or folder')
  @MorePeopleWouldSeeResponse()
  @PeopleWouldLoseAccessResponse()
  @LevelTooLowResponse()
  edit(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Body({ schema: EditDocumentInput }) input: EditDocumentInput,
  ): Promise<Document> {
    return this.documents.edit(signedIn, id, input);
  }

  @Delete(':id')
  @Endpoint({
    id: 'moveDocumentToTrash',
    summary: 'Move a document to the trash',
    area: 'Documents',
    description:
      "Moves one of the organization's documents to the trash, from where it can be restored. Until then it answers `404` here like a document that doesn't exist.",
  })
  @Needs('documents.delete')
  @Records('document.trashed')
  @RespondsNoContent()
  @DocumentNotFoundResponse("in use in the caller's organization")
  @LevelTooLowResponse()
  moveToTrash(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<void> {
    return this.documents.moveToTrash(signedIn, id);
  }

  @Put(':id/tags/:tagId')
  @Endpoint({
    id: 'addDocumentTag',
    summary: 'Add a tag to a document',
    area: 'Documents',
    description:
      "Puts a tag on a document and answers the whole document. A tag already there is fine. Leaves the document's updated time alone.",
  })
  @Needs('documents.edit')
  @Records('document.tag_added')
  @Responds(Document)
  @DocumentTagNotFoundResponse()
  @TooManyTagsResponse()
  @LevelTooLowResponse()
  addTag(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: malformed ids must answer 404 like unknown ones (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('tagId') tagId: string,
  ): Promise<Document> {
    return this.documentTags.add(signedIn, id, tagId);
  }

  @Delete(':id/tags/:tagId')
  @Endpoint({
    id: 'removeDocumentTag',
    summary: 'Take a tag off a document',
    area: 'Documents',
    description:
      "Takes a tag off a document and answers the whole document. A tag not there is fine. Leaves the document's updated time alone.",
  })
  @Needs('documents.edit')
  @Records('document.tag_removed')
  @Responds(Document)
  @DocumentTagNotFoundResponse()
  @LevelTooLowResponse()
  removeTag(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: malformed ids must answer 404 like unknown ones (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('tagId') tagId: string,
  ): Promise<Document> {
    return this.documentTags.remove(signedIn, id, tagId);
  }

  @Put(':id/fields/:fieldId')
  @Endpoint({
    id: 'setDocumentFieldValue',
    summary: 'Fill in a field on a document',
    area: 'Documents',
    description:
      "Fills in one field on a document and answers the whole document. The value is text (for a select field, the id of the option chosen), for a user field the whole list of user ids in the order to keep, or `true` / `false` for a yes/no field; the field's type says what is accepted, and text empty once trimmed or an empty list clears the field (a yes/no answer is cleared only with `DELETE`). Only users newly added are checked. Setting the value already there is fine. Updated at and by move only when the value really changes (for a user field: users added, removed, replaced or reordered).",
  })
  @Needs('documents.edit')
  @Records('document.field_set', 'document.field_cleared')
  @Responds(Document)
  @DocumentFieldNotFoundResponse(
    ", or a user newly added to a user field who is not the organization's user, or a malformed user id (user_not_found), or a select field's value that is not one of its options (option_not_found)",
  )
  @UserDeactivatedResponse()
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      "A value the field's type refuses (validation_failed), or a multi-select field, whose options are added and removed one at a time with PUT or DELETE /api/v1/documents/{id}/fields/{fieldId}/options/{optionId} (use_option_calls)",
    content: problemContent,
  })
  @LevelTooLowResponse()
  setValue(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: malformed ids must answer 404 like unknown ones (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
    @Body({ schema: SetValueInput }) input: SetValueInput,
  ): Promise<Document> {
    return this.documentValues.set(signedIn, id, fieldId, input.value);
  }

  @Delete(':id/fields/:fieldId')
  @Endpoint({
    id: 'clearDocumentFieldValue',
    summary: 'Clear a field on a document',
    area: 'Documents',
    description:
      'Clears one field on a document and answers the whole document. A field with no value is fine. Updated at and by move only when there was a value.',
  })
  @Needs('documents.edit')
  @Records('document.field_cleared')
  @Responds(Document)
  @DocumentFieldNotFoundResponse()
  @LevelTooLowResponse()
  clearValue(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: malformed ids must answer 404 like unknown ones (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
  ): Promise<Document> {
    return this.documentValues.clear(signedIn, id, fieldId);
  }

  @Put(':id/fields/:fieldId/options/:optionId')
  @Endpoint({
    id: 'addDocumentFieldOption',
    summary: "Add an option to a document's field",
    area: 'Documents',
    description:
      "Adds one option to a multi-select field's value on a document and answers the whole document. An option already there is fine. The document lists its options in the field's option order, never the order they were added. Updated at and by move only when the option was not there.",
  })
  @Needs('documents.edit')
  @Records('document.field_set')
  @Responds(Document)
  @OptionCallRefusedResponse()
  @DocumentFieldNotFoundResponse(OptionNotFoundAlso)
  @LevelTooLowResponse()
  addOption(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: malformed ids must answer 404 like unknown ones (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
    @Param('optionId') optionId: string,
  ): Promise<Document> {
    return this.documentValues.addOption(signedIn, id, fieldId, optionId);
  }

  @Delete(':id/fields/:fieldId/options/:optionId')
  @Endpoint({
    id: 'removeDocumentFieldOption',
    summary: "Remove an option from a document's field",
    area: 'Documents',
    description:
      "Removes one option from a multi-select field's value on a document, keeping the others, and answers the whole document. An option not there is fine. Updated at and by move only when the option was there.",
  })
  @Needs('documents.edit')
  @Records('document.field_set', 'document.field_cleared')
  @Responds(Document)
  @OptionCallRefusedResponse()
  @DocumentFieldNotFoundResponse(OptionNotFoundAlso)
  @LevelTooLowResponse()
  removeOption(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: malformed ids must answer 404 like unknown ones (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('fieldId') fieldId: string,
    @Param('optionId') optionId: string,
  ): Promise<Document> {
    return this.documentValues.removeOption(signedIn, id, fieldId, optionId);
  }

  @Get(':id/download')
  @Endpoint({
    id: 'downloadDocument',
    summary: 'Download a document',
    area: 'Documents',
    description:
      "Downloads the document's current version, always as an attachment to save under its file name. Storage failing mid-way cuts the connection (headers are already sent, so the browser marks the download failed); a client that goes away releases the storage stream at once.",
  })
  @Needs('documents.download')
  @Records('document.downloaded')
  @LevelTooLowResponse()
  @DownloadResponses()
  async download(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Res({ passthrough: true }) response: StoredFileResponse,
  ): Promise<StreamableFile> {
    const file = await this.documents.download(signedIn, id);
    return streamStoredFile(response, {
      stream: file.stream,
      headers: downloadHeaders(file),
      describedAs: `Download of document ${id}`,
      logger: this.logger,
    });
  }

  @Get(':id/preview')
  @Endpoint({
    id: 'previewDocument',
    summary: 'Preview a document',
    area: 'Documents',
    description:
      "Sends the current version's file for an app's own viewer to draw, with a download's \"save, never open\" headers: only a PDF, JPG, PNG, WebP or TXT, and a TXT as UTF-8, at most its first 1 MB. Streams like a download.",
  })
  @Needs('documents.view')
  @RecordsNothing()
  @PreviewResponses()
  async preview(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Res({ passthrough: true }) response: StoredFileResponse,
  ): Promise<StreamableFile> {
    const file = await this.documents.preview(signedIn, id);
    return streamStoredFile(response, {
      stream: file.stream,
      headers: previewHeaders(file),
      describedAs: `Preview of document ${id}`,
      logger: this.logger,
    });
  }
}
