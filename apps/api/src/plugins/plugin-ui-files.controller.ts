import { Controller, Get, HttpStatus, Param, Res } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import type { FileResponse } from '../api-pattern/raw-file.js';
import { AnyRole } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { framePermissions } from './plugin-frames.js';
import { PluginUIService } from './plugin-ui.js';

/** A UI file or frame page is cached for good: its address changes whenever its content does. */
const cachedForGood = 'private, max-age=31536000, immutable';

/**
 * A plugin's UI files (ADR 0096) and its frame page (ADR 0105), for people signed in, at addresses
 * carrying their fingerprint.
 */
@InternalEndpoint(
  'A plugin UI file is loaded by the browser for the person looking; no token loads one.',
)
@Controller('v1/plugins/:name/ui')
export class PluginUIFilesController {
  constructor(private readonly pluginUI: PluginUIService) {}

  @Get(':file')
  @Endpoint({
    id: 'getPluginUIFile',
    summary: 'Get a plugin UI file',
    description:
      'A plugin’s UI file (`<fingerprint>.js`) or its CSS file (`<fingerprint>.css`), byte for byte as its folder held it when PaperStack started, at the address `listPluginUI` gives. The fingerprint changes whenever the content does, so it is cached for good; an old or unknown one answers `404`.',
  })
  @AnyRole()
  @ApiProduces('text/javascript', 'text/css')
  @ApiOkResponse({
    description: 'The UI file, JavaScript or CSS',
    content: {
      'text/javascript': { schema: { type: 'string' } },
      'text/css': { schema: { type: 'string' } },
    },
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Not signed in (not_signed_in)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'No such plugin, or no UI file of it at this fingerprint: old, made up or malformed (plugin_ui_file_not_found)',
    content: problemContent,
  })
  async serve(
    // No Zod schemas on purpose: a malformed name or address answers 404 like an unknown one.
    @Param('name') name: string,
    @Param('file') address: string,
    @Res() response: FileResponse,
  ): Promise<void> {
    const { file, type } = await this.pluginUI.file(name, address);
    response
      .set({
        'content-type': type,
        'x-content-type-options': 'nosniff',
        'cache-control': cachedForGood,
      })
      .send(file.bytes);
  }

  @Get(':fingerprint/frame')
  @Endpoint({
    id: 'getPluginFramePage',
    summary: 'Get a plugin frame page',
    description:
      'The page a plugin that isn’t official shows its sections in, inside a sandboxed frame, at the address `listPluginUI` gives as its `frame`: one page holding PaperStack’s frame starter code, the plugin’s UI file, the frame’s stylesheet, the plugin’s CSS and the font, loading nothing else. Only while the plugin is installed, on and not held off in the caller’s organization; always sent sandboxed (scripts and forms only), with a Content-Security-Policy that runs only its own two scripts and reaches no server, and a Permissions-Policy turning off camera, microphone, location, clipboard and the like. The fingerprint changes whenever the page does, so it is cached for good; an old or unknown one, or any plugin it isn’t open for, answers `404`.',
  })
  @AnyRole()
  @ApiProduces('text/html')
  @ApiOkResponse({
    description: 'The frame page',
    content: { 'text/html': { schema: { type: 'string' } } },
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Not signed in (not_signed_in)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'No frame page at this address for the caller: no such plugin, not running in their organization, official, or an old, made up or malformed fingerprint (plugin_ui_file_not_found)',
    content: problemContent,
  })
  async frame(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schemas on purpose: a malformed name or fingerprint answers 404 like an unknown one.
    @Param('name') name: string,
    @Param('fingerprint') fingerprint: string,
    @Res() response: FileResponse,
  ): Promise<void> {
    const page = await this.pluginUI.frame(signedIn, name, fingerprint);
    response
      .set({
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': page.policy,
        'permissions-policy': framePermissions,
        'x-content-type-options': 'nosniff',
        'cache-control': cachedForGood,
      })
      .send(page.bytes);
  }
}
