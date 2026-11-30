import { Body, Controller, Get, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { AnyRole } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { PluginListActions } from './plugin-list-actions.js';
import {
  PluginListActionParams,
  StartedPluginJobRun,
  StartedRunParams,
  StartPluginListActionInput,
} from './plugin-list-actions.schemas.js';

/** Plugin list actions (ADR 0110): a plugin's job started on the documents a person selected. */
@InternalEndpoint(
  'A plugin list action is a person pressing a plugin’s button on their selection in the browser; no token may start or follow one.',
)
@Controller('v1/plugin-list-actions')
export class PluginListActionsController {
  constructor(private readonly listActions: PluginListActions) {}

  @Post(':plugin/:action')
  @Endpoint({
    id: 'startPluginListAction',
    summary: 'Start a plugin list action',
    description:
      'Starts one job run of the job a plugin’s list action names, on the documents the person selected, and answers it waiting: the worker runs it in the background, in the plugin’s own process, handing the plugin one document id at a time with an empty input (`{}`); the job’s listing step never runs. Every start is a new run. All or nothing: before anything starts, the plugin must be installed, on, not held off, have every plugin it needs running and its required settings, and have fewer than 1,000 runs waiting or running; its manifest must list the action; the person’s role must hold the action’s `needs`; and every document must be in use, reached by the person at the level `needs` implies (View for documents.view, Download for documents.download, Delete for documents.delete, Edit for any other) and visible to plugins (not limited, not in a limited folder). The changes the job then makes are the plugin’s own.',
  })
  @AnyRole()
  @Records('plugin.list_action_run')
  @Responds(StartedPluginJobRun)
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'No document, more than 1,000, or one named twice (validation_failed)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: "The caller's role doesn't hold the action's `needs` (not_allowed)",
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'There is no such plugin, or its folder can’t be read (plugin_not_found); its manifest lists no such list action (plugin_list_action_not_found); or one of the documents is not in use, not reached at the level `needs` implies, not visible to plugins, or a malformed id (document_not_found)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The plugin isn’t installed (plugin_not_installed), is off (plugin_off), doesn’t fit this PaperStack (plugin_doesnt_fit), is held off because its folder is missing or can’t be read (plugin_held_off), needs a plugin that isn’t running in the organization (plugin_needs_plugins, with `needs` listing every one and why, checked before settings), has a required setting empty (plugin_needs_settings, with `settings`), or has 1,000 runs waiting or running in the organization already (plugin_too_many_runs, “Too many runs waiting”)',
    content: problemContent,
  })
  start(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: PluginListActionParams }) { plugin, action }: PluginListActionParams,
    @Body({ schema: StartPluginListActionInput }) { documentIds }: StartPluginListActionInput,
  ): Promise<StartedPluginJobRun> {
    return this.listActions.start(signedIn, plugin, action, documentIds);
  }

  @Get(':plugin/runs/:run')
  @Endpoint({
    id: 'getStartedPluginJobRun',
    summary: 'Get a plugin job run you started',
    description:
      'Reads one job run of a plugin in the caller’s organization that the caller started themselves, such as a list action’s, so the page that started it can report back: its state, item counts and the ids of the documents whose items failed, in the order they ran. Any other run answers as not found, whoever asks; the Owner and Admins read every run with `getPluginJobRun`.',
  })
  @AnyRole()
  @Responds(StartedPluginJobRun)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'There is no such plugin (plugin_not_found), or it has no such run in the caller’s organization that the caller started (plugin_job_run_not_found)',
    content: problemContent,
  })
  read(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: StartedRunParams }) { plugin, run }: StartedRunParams,
  ): Promise<StartedPluginJobRun> {
    return this.listActions.read(signedIn, plugin, run);
  }
}
