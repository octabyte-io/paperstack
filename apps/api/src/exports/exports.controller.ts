import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpStatus,
  Logger,
  Param,
  Post,
  Query,
  Res,
  type StreamableFile,
} from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { ListQuery } from '../api-pattern/list-page.js';
import { PersonOnly } from '../api-pattern/not-for-plugins.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { type StoredFileResponse, streamStoredFile } from '../api-pattern/stream-stored-file.js';
import { Records, RecordsNothing } from '../audit/records.js';
import { DownloadResponses, downloadHeaders } from '../documents/download-headers.js';
import { FolderNotFoundResponse } from '../folders/folder-not-found.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import {
  Export,
  ExportPage,
  ExportPreview,
  PreviewExportInput,
  StartExportInput,
} from './exports.schemas.js';
import { type ExportDownload, ExportsService } from './exports.service.js';

/** What the `404` of a route naming one export means. */
const exportNotFoundMeaning =
  'No such export, one someone else started (even for the Owner or an Admin), or a malformed id (export_not_found)';

/** The `404` of a route naming one export. */
const ExportNotFoundResponse = () =>
  ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: exportNotFoundMeaning,
    content: problemContent,
  });

/**
 * A download's usual headers (ADR 0005), except that it takes byte ranges (ADR 0142), names the
 * ZIP for `If-Range` and, for a part, says which bytes it holds.
 */
function exportDownloadHeaders(file: ExportDownload): Record<string, string> {
  const { range, size } = file;
  return {
    ...downloadHeaders(file),
    'accept-ranges': 'bytes',
    etag: file.etag,
    'last-modified': file.lastModified,
    ...(range && {
      'content-length': String(range.end - range.start + 1),
      'content-range': `bytes ${String(range.start)}-${String(range.end)}/${String(size)}`,
    }),
  };
}

/** The caller's own exports (ADR 0142): each belongs to the person who started it. */
@Controller('v1/exports')
export class ExportsController {
  private readonly logger = new Logger('Exports');

  constructor(private readonly exports: ExportsService) {}

  @Post()
  @Endpoint({
    id: 'startExport',
    summary: 'Start an export',
    area: 'Exports',
    description:
      "Starts building one ZIP of what `scope` names: a `folder` (the folder itself and every folder inside it you can see, empty ones too), a `selection` of documents (each keeping its full folder path, with only the folders it needs), or the whole `organization` (every folder you can see, empty ones too, with the documents at the top straight in `files/`), which only the Owner and Admins may export (a Member or Viewer gets `403 not_allowed`). Each document's file is named by its title, with its older versions beside it as `<Title> (version N).<ext>` for `versions: all` and left out for `versions: current`. Each version's words sit under `text/` at the same folder path, as UTF-8 `<file's name> - file text.txt` for its file text and `<file's name> - <plugin's name>.txt` for each plugin's text, none when it has no words. `documents.csv` lists each document's metadata for spreadsheets, and `export.json` the same typed for tools (with a `formatVersion`, raised only for a change that breaks tools): the tags and fields, each document's values and each version's Change note, size, SHA-256, path and text files, or why it has none. `left out.csv` names the documents you may only view, which are not in it. `READ ME.txt` explains the ZIP in plain words: who exported what and when, what each part is, the counts, what was left out and why, and each name changed so it unpacks cleanly. Documents in the trash and those hidden from you are never in it, even when selected. The server builds it in the background from one frozen moment, one export at a time across the whole server, in the order they were started: follow it with `getExport` until it is `ready`, then download it with `downloadExport`.",
  })
  @Needs('documents.download')
  @PersonOnly()
  @Records('export.started')
  @FolderNotFoundResponse()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'You already have an export waiting or being built (export_in_progress), you already keep 5 ready exports (too_many_ready_exports), or every document is View-only for you (nothing_to_export); `detail` says so in the Export dialog’s words',
    content: problemContent,
  })
  @Responds(Export, HttpStatus.ACCEPTED)
  start(
    @SignedIn() signedIn: SignedInContext,
    @Body({ schema: StartExportInput }) input: StartExportInput,
  ): Promise<Export> {
    return this.exports.start(signedIn, input);
  }

  @Post('preview')
  @Endpoint({
    id: 'previewExport',
    summary: 'Preview an export',
    area: 'Exports',
    description:
      "Answers what an export of `scope` would hold if you started it now, without starting it: how many documents go in, how many are left out because you may only view them, and its rough size with every version and with current versions only, from the stored file sizes (never exact: the ZIP adds a little). Documents hidden from you and those in the trash are never counted. `refusal` says, with the start's own `code` and `detail`, why `startExport` would be refused now: an export of yours already waiting or being built, 5 ready exports kept, or nothing to export because every document is View-only. `emailsWhenDone` says whether an email will tell you once it is ready or has failed (email is set up on the server). Only the Owner and Admins may preview the whole `organization`.",
  })
  @Needs('documents.download')
  @PersonOnly()
  @RecordsNothing()
  @FolderNotFoundResponse()
  @Responds(ExportPreview)
  preview(
    @SignedIn() signedIn: SignedInContext,
    @Body({ schema: PreviewExportInput }) input: PreviewExportInput,
  ): Promise<ExportPreview> {
    return this.exports.preview(signedIn, input);
  }

  @Get()
  @Endpoint({
    id: 'listExports',
    summary: 'List your exports',
    area: 'Exports',
    description:
      "Lists the exports you started, newest first, a page at a time: send the previous page's `nextCursor` as `cursor` for the next one. Nobody else's exports are ever listed, not even for the Owner or an Admin.",
  })
  @Needs('documents.download')
  @PersonOnly()
  @Responds(ExportPage)
  list(
    @SignedIn() signedIn: SignedInContext,
    @Query({ schema: ListQuery }) query: ListQuery,
  ): Promise<ExportPage> {
    return this.exports.list(signedIn, query);
  }

  @Get(':id')
  @Endpoint({
    id: 'getExport',
    summary: 'Get an export',
    area: 'Exports',
    description:
      'Answers one export you started: its state, counts and, while it is `running`, how far it got (saved about once a second).',
  })
  @Needs('documents.download')
  @PersonOnly()
  @ExportNotFoundResponse()
  @Responds(Export)
  get(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<Export> {
    return this.exports.get(signedIn, id);
  }

  @Post(':id/cancel')
  @Endpoint({
    id: 'cancelExport',
    summary: 'Cancel an export',
    area: 'Exports',
    description:
      'Cancels a `waiting` or `running` export you started, at once and without asking again: a running one stops after the document it is writing, and whatever of its ZIP was stored is deleted. Answers the export, now `cancelled`.',
  })
  @Needs('documents.download')
  @PersonOnly()
  @Records('export.cancelled')
  @ExportNotFoundResponse()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'The export is no longer waiting or being built (export_not_live)',
    content: problemContent,
  })
  @Responds(Export)
  cancel(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<Export> {
    return this.exports.cancel(signedIn, id);
  }

  @Delete(':id')
  @Endpoint({
    id: 'deleteExport',
    summary: 'Delete an export',
    area: 'Exports',
    description:
      'Deletes a `ready` export you started before its 7 days are up: its ZIP is removed from storage at once, and the export is no longer listed.',
  })
  @Needs('documents.download')
  @PersonOnly()
  @Records('export.deleted')
  @RespondsNoContent()
  @ExportNotFoundResponse()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'The export is not ready, so there is nothing to delete yet (export_not_ready)',
    content: problemContent,
  })
  async delete(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<void> {
    await this.exports.delete(signedIn, id);
  }

  @Get(':id/download')
  @Endpoint({
    id: 'downloadExport',
    summary: 'Download an export',
    area: 'Exports',
    description:
      'Downloads the ZIP of a `ready` export you started, always as an attachment to save under its name, such as `PaperStack export - Clients - 2026-11-04.zip`. Only the person who started it may download it, until it expires 7 days after it was ready (`keepUntil`). Unlike other downloads it takes one HTTP byte range (`Range: bytes=<start>-<end>`, `bytes=<start>-` or `bytes=-<last bytes>`), so a broken download resumes where it stopped: it answers `206` with that part and its `Content-Range`. Send the `ETag` or `Last-Modified` it answered as `If-Range` to get the whole ZIP instead should it not be the same file. Storage failing mid-way cuts the connection; a client that goes away releases the storage stream at once.',
  })
  @Needs('documents.download')
  @PersonOnly()
  @Records('export.downloaded')
  @ApiResponse({
    status: HttpStatus.PARTIAL_CONTENT,
    description:
      'The asked part of the ZIP, with `Content-Range: bytes <start>-<end>/<size>` and `Accept-Ranges: bytes`',
    content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'The export is not ready to download (export_not_ready)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.GONE,
    description: 'The export was kept its 7 days and its ZIP is deleted (export_expired)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE,
    description:
      'The asked range starts past the end of the ZIP (export_range_not_satisfiable), with `Content-Range: bytes */<size>`',
    content: problemContent,
  })
  @DownloadResponses({
    of: 'The export',
    savedAs: "the export's ZIP name",
    notFound: exportNotFoundMeaning,
  })
  async download(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
    @Headers('range') range: string | undefined,
    @Headers('if-range') ifRange: string | undefined,
    @Res({ passthrough: true })
    response: StoredFileResponse & { status: (code: number) => unknown },
  ): Promise<StreamableFile> {
    const file = await this.exports.download(signedIn, id, { range, ifRange });
    if (file.range) response.status(HttpStatus.PARTIAL_CONTENT);
    return streamStoredFile(response, {
      stream: file.stream,
      headers: exportDownloadHeaders(file),
      describedAs: `Download of export ${id}`,
      logger: this.logger,
    });
  }
}
