import {
  Controller,
  Get,
  HttpStatus,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
  type StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Endpoint } from '../api-pattern/endpoint.js';
import { ApiParam, ApiResponse } from '@nestjs/swagger';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { Records, RecordsNothing } from '../audit/records.js';
import {
  type HeaderResponse,
  type StoredFileResponse,
  streamStoredFile,
} from '../api-pattern/stream-stored-file.js';
import { FloodCount } from '../flood-limit/flood-limit.js';
import { Needs } from '../roles/actions.js';
import { LevelTooLowResponse } from '../sight/level-too-low.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { FileUploadBody, noFileSent, RefusedFileResponses } from '../uploads/file-upload.js';
import { UploadErrorsInterceptor } from '../uploads/upload-errors.interceptor.js';
import { DocumentNotFoundResponse } from './document-not-found.js';
import { VersionListQuery, VersionPage } from './document-versions.schemas.js';
import { DocumentVersionsService } from './document-versions.service.js';
import { UploadedDocument } from './documents.schemas.js';
import { DownloadResponses, downloadHeaders, type SentFile } from './download-headers.js';
import { PreviewResponses, previewHeaders } from './stored-preview.js';
import { fieldsAfterFile, type StoredFile } from './upload-storage.js';
import { VersionUploadInterceptor } from './version-upload.interceptor.js';

interface VersionUploadRequest {
  headers: { 'content-type'?: string };
  body?: object;
}

/** How a version's download and preview document what they send and when they answer 404. */
const versionResponseDocs: SentFile = {
  of: 'The version',
  savedAs: "the document's file name, with the version's own extension,",
  notFound:
    "No such document in use in the caller's organization, or a malformed id (document_not_found); no such version of it, or a malformed number (version_not_found)",
};

/** The versions of the caller's organization's documents. */
@Controller('v1/documents/:id/versions')
export class DocumentVersionsController {
  private readonly logger = new Logger('Documents');

  constructor(private readonly versions: DocumentVersionsService) {}

  @Post()
  @Endpoint({
    id: 'addDocumentVersion',
    summary: 'Add a version',
    area: 'Versions',
    description:
      "Adds a version to a document: a `multipart/form-data` body with an optional `changeNote` field, then one part named `file` (the document is checked, and the Change note too, before any of the file is read). The file becomes the document's current version, numbered one past the highest; the document takes its extension, and its title, tags, fields, folder and description stay. Answers the whole document, plus `duplicateOf`: the documents already keeping the same bytes, as the duplicate check names them but leaving out the version just added (an older version of this document may be named). A duplicate is never refused.",
  })
  @Needs('documents.edit')
  @Records('version.added')
  @FloodCount('uploads')
  @UseInterceptors(
    UploadErrorsInterceptor,
    VersionUploadInterceptor,
    FileInterceptor('file', { limits: { fields: 1 } }),
  )
  @FileUploadBody({ changeNote: true })
  // The interceptor reads the document's id before the file, so no parameter here declares it.
  @ApiParam({ name: 'id', type: String })
  @Responds(UploadedDocument, HttpStatus.CREATED)
  @RefusedFileResponses()
  @DocumentNotFoundResponse("in use in the caller's organization")
  @LevelTooLowResponse()
  async add(
    @SignedIn() signedIn: SignedInContext,
    @UploadedFile() file: StoredFile | undefined,
    @Req() request: VersionUploadRequest,
    @Res({ passthrough: true }) response: HeaderResponse,
  ): Promise<UploadedDocument> {
    if (!file) throw noFileSent(request.headers['content-type']);
    const document = await this.versions.add(signedIn, file, fieldsAfterFile(request, file));
    response.setHeader('location', `/api/v1/documents/${document.id}`);
    return document;
  }

  @Post(':number/restore')
  @Endpoint({
    id: 'restoreDocumentVersion',
    summary: 'Restore a version',
    area: 'Versions',
    description:
      "Restores a version (no body): copies an older version's file into a new version on top, marked `restoredFrom` that number, with no Change note. The document takes its extension, and its title, tags, fields, folder and description stay; the upload limits don't apply, since the file was accepted once. Answers the whole document; `duplicateOf` is always empty, as a restore never warns about a copy it was asked for.",
  })
  @Needs('documents.edit')
  @Records('version.restored')
  @Responds(UploadedDocument, HttpStatus.CREATED)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such document in use in the caller's organization, or a malformed id (document_not_found); no such version of it, or a malformed number (version_not_found)",
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'The version is already the current one (version_is_current)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    description:
      "The version's file is missing from storage (document_file_missing) or could not be copied (internal_error)",
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.INSUFFICIENT_STORAGE,
    description: 'The server is out of storage space (storage_full)',
    content: problemContent,
  })
  @LevelTooLowResponse()
  async restore(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: a malformed id or number must answer 404 like an unknown one (not
    // 400), so they can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('number') number: string,
    @Res({ passthrough: true }) response: HeaderResponse,
  ): Promise<UploadedDocument> {
    const document = await this.versions.restore(signedIn, id, number);
    response.setHeader('location', `/api/v1/documents/${document.id}`);
    return { ...document, duplicateOf: [] };
  }

  @Get()
  @Endpoint({
    id: 'listDocumentVersions',
    summary: 'List versions',
    area: 'Versions',
    description: "Lists the document's history, newest first, one page at a time.",
  })
  @Needs('documents.view')
  @Responds(VersionPage)
  @DocumentNotFoundResponse("in use in the caller's organization")
  list(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Query({ schema: VersionListQuery }) query: VersionListQuery,
  ): Promise<VersionPage> {
    return this.versions.list(signedIn, id, query);
  }

  @Get(':number/download')
  @Endpoint({
    id: 'downloadDocumentVersion',
    summary: 'Download a version',
    area: 'Versions',
    description:
      "Downloads one version of the document by its number, always as an attachment to save under the document's current file name with that version's own extension. Storage failing mid-way cuts the connection; a client that goes away releases the storage stream at once.",
  })
  @Needs('documents.download')
  @Records('version.downloaded')
  @LevelTooLowResponse()
  @DownloadResponses(versionResponseDocs)
  async download(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: a malformed id or number must answer 404 like an unknown one (not
    // 400), so they can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('number') number: string,
    @Res({ passthrough: true }) response: StoredFileResponse,
  ): Promise<StreamableFile> {
    const file = await this.versions.download(signedIn, id, number);
    return streamStoredFile(response, {
      stream: file.stream,
      headers: downloadHeaders(file),
      describedAs: `Download of version ${number} of document ${id}`,
      logger: this.logger,
    });
  }

  @Get(':number/preview')
  @Endpoint({
    id: 'previewDocumentVersion',
    summary: 'Preview a version',
    area: 'Versions',
    description:
      "Sends one version's file, by its number, for an app's own viewer to draw, judged by that version's own type: like the version's download (same name and \"save, never open\" headers), but only a PDF, JPG, PNG, WebP or TXT, and a TXT as UTF-8, at most its first 1 MB.",
  })
  @Needs('documents.view')
  @RecordsNothing()
  @PreviewResponses(versionResponseDocs)
  async preview(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: a malformed id or number must answer 404 like an unknown one (not
    // 400), so they can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('number') number: string,
    @Res({ passthrough: true }) response: StoredFileResponse,
  ): Promise<StreamableFile> {
    const file = await this.versions.preview(signedIn, id, number);
    return streamStoredFile(response, {
      stream: file.stream,
      headers: previewHeaders(file),
      describedAs: `Preview of version ${number} of document ${id}`,
      logger: this.logger,
    });
  }
}
