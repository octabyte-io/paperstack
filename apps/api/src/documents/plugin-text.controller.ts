import { Body, Controller, HttpStatus, Param, Put } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { versionTextLimits } from '@paperstack/limits';
import { Endpoint } from '../api-pattern/endpoint.js';
import { PluginOnly } from '../api-pattern/plugin-only.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { PluginTextBody, PluginTextSaved } from './file-text.schemas.js';
import { pluginTextBodyLimit, pluginTextRoute } from './plugin-text-body.js';
import { PluginTextService } from './plugin-text.service.js';

/** The most characters of a plugin's text kept, in words. */
const mostCharacters = versionTextLimits.mostCharacters.toLocaleString('en-US');

/** The text plugins hand in for the versions of their organization's documents (ADR 0116). */
@Controller(pluginTextRoute.controller)
export class PluginTextController {
  constructor(private readonly pluginTexts: PluginTextService) {}

  @Put(pluginTextRoute.handler)
  @Endpoint({
    id: 'setPluginText',
    summary: "Hand in a plugin's text for a version",
    area: 'Versions',
    description: `Keeps \`text\` as the calling plugin's words for one version of a document, by its number (any version, not only the current one), so search finds the document by them and its text reads list them in \`pluginTexts\`. Only a plugin's own plugin token may call it. The text is tidied and kept as file text is: at most its first ${mostCharacters} characters, with \`cut\` saying it was shortened; an empty text means the file was read fine and holds no words. It replaces the plugin's own earlier text for the version, never another plugin's or the file text; the same text again changes nothing and keeps \`savedAt\`. The body may be up to ${pluginTextBodyLimit}. Each change sends the event \`version.text_saved\`, which the plugin that handed the text in never hears.`,
  })
  @Needs('documents.edit')
  @PluginOnly()
  @Records('version.text_saved')
  @Responds(PluginTextSaved)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      "No such document in use in the caller's organization, or a malformed id (document_not_found); no such version of it, or a malformed number (version_not_found)",
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.PAYLOAD_TOO_LARGE,
    description: `The body is over ${pluginTextBodyLimit} (text_too_large)`,
    content: problemContent,
  })
  set(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: a malformed id or number must answer 404 like an unknown one (not
    // 400), so they can't be probed. The service checks the format.
    @Param('id') id: string,
    @Param('number') number: string,
    @Body({ schema: PluginTextBody }) body: PluginTextBody,
  ): Promise<PluginTextSaved> {
    return this.pluginTexts.set(signedIn, id, number, body.text);
  }
}
