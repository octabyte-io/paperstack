import { Body, Controller, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { AnyRole } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { PluginCalls } from './plugin-calls.js';
import { PluginCallAnswer, PluginCallParams, RunPluginCallInput } from './plugin-calls.schemas.js';

/** Plugin calls (ADR 0086): a plugin's buttons and sections run its code for the person looking. */
@InternalEndpoint(
  'A plugin call is a person pressing a plugin’s button in the browser; no token may press plugin buttons.',
)
@Controller('v1/plugin-calls')
export class PluginCallsController {
  constructor(private readonly calls: PluginCalls) {}

  @Post(':plugin/:call')
  @Endpoint({
    id: 'runPluginCall',
    summary: 'Run a plugin call',
    description:
      'Runs one of a plugin’s calls for the person calling, in the plugin’s own process, and answers what the plugin answered: a document call on a document, a settings call (from the plugin’s settings section) on none. Before any plugin code runs, the plugin must be installed, on, not held off and have its required settings; its manifest must list the call; a document must be sent for a document call and none for a settings call; the person’s role must hold the action the call needs (plugins.manage for a settings call, so the Owner and Admins only); and, for a document call, the person must reach the document at View for a read call or Edit for a change call, the document not in the trash and visible to plugins (not limited, not in a limited folder). The plugin then acts only as itself: the person is handed to it as plain facts, and no call can save the plugin’s settings.',
  })
  @AnyRole()
  @Records('plugin.call_run')
  @Responds(PluginCallAnswer)
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description:
      'The input is over 64 KB, or a document call was sent no document or a settings call one (validation_failed)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'There is no such plugin, or its folder can’t be read (plugin_not_found); its manifest lists no such call (plugin_call_not_found); or no such document in use that the caller reaches at the level the call needs and plugins can see, or a malformed id (document_not_found)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: "The caller's role doesn't hold the action the call needs (not_allowed)",
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The plugin isn’t installed (plugin_not_installed), is off (plugin_off), doesn’t fit this PaperStack (plugin_doesnt_fit), is held off because its folder is missing or can’t be read (plugin_held_off), needs a plugin that isn’t running in the organization (plugin_needs_plugins, with `needs` listing every one and why, checked before settings), or has a required setting empty (plugin_needs_settings, with `settings`)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.BAD_GATEWAY,
    description:
      'The plugin’s call failed, gave up (`detail` carries its message), or answered more than 64 KB or something other than plain JSON (plugin_call_failed)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    description: 'The plugin has 20 calls running at once already (plugin_too_many_calls)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.GATEWAY_TIMEOUT,
    description: 'The plugin’s call took longer than its 10 seconds (plugin_call_timed_out)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.SERVICE_UNAVAILABLE,
    description: 'The worker, where the call runs, isn’t answering (plugin_unavailable)',
    content: problemContent,
  })
  run(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: PluginCallParams }) { plugin, call }: PluginCallParams,
    @Body({ schema: RunPluginCallInput }) body: RunPluginCallInput,
  ): Promise<PluginCallAnswer> {
    return this.calls.run(signedIn, plugin, call, body);
  }
}
