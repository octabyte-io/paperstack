import { Controller, Get, HttpStatus, Param } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { RecordsNothing } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { DocumentNotFoundResponse } from './document-not-found.js';
import { FileText } from './file-text.schemas.js';
import { FileTextService } from './file-text.service.js';

/** What the file text answers, said once for both addresses. */
const answers =
  'Always answers 200 for a document the caller sees: `state` says whether the file was `read` (its words in `text`, empty for a file with no words such as a scanned page), is `not_read_yet`, or `failed` to be read (both with an empty `text`), and `cut` whether the words were shortened at the 1,000,000-character limit.';

/** The file text of the versions of the caller's organization's documents (ADR 0027). */
@Controller('v1/documents/:id')
export class FileTextController {
  constructor(private readonly fileTexts: FileTextService) {}

  @Get('text')
  @Endpoint({
    id: 'getDocumentText',
    summary: "Read a document's file text",
    area: 'Documents',
    description: `Sends the words read from the current version's file, as search finds the document by them. ${answers}`,
  })
  @Needs('documents.view')
  @RecordsNothing()
  @Responds(FileText)
  @DocumentNotFoundResponse("in use in the caller's organization")
  ofCurrent(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema on purpose: a malformed id must answer 404 like an unknown one (not 400), so ids
    // can't be probed. The service checks the format.
    @Param('id') id: string,
  ): Promise<FileText> {
    return this.fileTexts.ofCurrent(signedIn, id);
  }

  @Get('versions/:number/text')
  @Endpoint({
    id: 'getDocumentVersionText',
    summary: "Read a version's file text",
    area: 'Versions',
    description: `Sends the words read from one version's file, by its number; each version keeps its own. ${answers}`,
  })
  @Needs('documents.view')
  @RecordsNothing()
  @Responds(FileText)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such document in use in the caller's organization, or a malformed id (document_not_found); no such version of it, or a malformed number (version_not_found)",
    content: problemContent,
  })
  ofVersion(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: a malformed id or number must answer 404 like an unknown one (not
    // 400), so they can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('number') number: string,
  ): Promise<FileText> {
    return this.fileTexts.ofVersion(signedIn, id, number);
  }
}
