import { Controller, Get, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { PluginCommands } from './plugin-commands.js';
import {
  PluginCommandParams,
  PluginJobRun,
  PluginJobRunParams,
  PluginJobRuns,
  PluginJobRunsQuery,
} from './plugin-jobs.schemas.js';
import { PluginParams } from './plugins.schemas.js';

/** A plugin's commands and job runs, on its page in Settings → Plugins (ADR 0075). */
@InternalEndpoint(
  'Plugin commands mean a person decided, in the browser; no token may ever start or read plugin jobs.',
)
@Controller('v1/plugins')
export class PluginJobsController {
  constructor(private readonly commands: PluginCommands) {}

  @Get(':name/runs')
  @Endpoint({
    id: 'listPluginJobRuns',
    summary: 'List a plugin’s job runs',
    description:
      'Lists the job runs of a plugin in the caller’s organization, as its page shows them: the latest run of each of its commands, in the order its manifest lists the commands (a command that never ran, or that its manifest no longer lists, has none); its waiting and running runs, oldest first; its latest 100 runs that ended and that no event handler started, the latest first; and the runs its event handlers started that ended, grouped per job per day (judged in `tz`), the latest 20 groups, each with its counts and latest 25 runs. Each run with its state, item counts and, once stopped, why.',
  })
  @Needs('plugins.manage')
  @Responds(PluginJobRuns)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'There is no such plugin, or its folder can’t be read (plugin_not_found)',
    content: problemContent,
  })
  listRuns(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: PluginParams }) { name }: PluginParams,
    @Query({ schema: PluginJobRunsQuery }) { tz }: PluginJobRunsQuery,
  ): Promise<PluginJobRuns> {
    return this.commands.list(signedIn.membership.organizationId, name, tz);
  }

  @Post(':name/commands/:command/run')
  @Endpoint({
    id: 'runPluginCommand',
    summary: 'Run a plugin command',
    description:
      'Starts a job run of the job a plugin’s command names, in the caller’s organization, with the command’s fixed input, and answers it waiting: the worker runs it in the background, in the plugin’s own process. While the command’s last run is still waiting or running, it isn’t started again. A plugin that is off, or held off because it doesn’t fit or its folder is missing or can’t be read, runs no command.',
  })
  @Needs('plugins.manage')
  @Records('plugin.command_run')
  @Responds(PluginJobRun)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'There is no such plugin, or its folder can’t be read (plugin_not_found), or it has no such command (plugin_command_not_found)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The plugin isn’t installed (plugin_not_installed), is off (plugin_off), doesn’t fit this PaperStack (plugin_doesnt_fit), is held off because its folder is missing or can’t be read (plugin_held_off), needs a plugin that isn’t running in the organization (plugin_needs_plugins, with `needs` listing every one and why, checked before settings), has a required setting empty (plugin_needs_settings, with `settings`), the command’s last run is still waiting or running (plugin_command_running), or the plugin has 1,000 runs waiting or running in the organization already (plugin_too_many_runs, “Too many runs waiting”)',
    content: problemContent,
  })
  run(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: PluginCommandParams }) { name, command }: PluginCommandParams,
  ): Promise<PluginJobRun> {
    return this.commands.run(signedIn, name, command);
  }

  @Post(':name/runs/:run/stop')
  @Endpoint({
    id: 'stopPluginJobRun',
    summary: 'Stop a plugin job run',
    description:
      'Stops a waiting or running job run of a plugin in the caller’s organization at once, and answers it stopped by the caller. The item in progress is cut off and its late result ignored; items not worked yet are dropped, and none of them is tried again. Items already done stay done. A run that ended is not stopped.',
  })
  @Needs('plugins.manage')
  @Records('plugin.run_stopped')
  @Responds(PluginJobRun)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'There is no such plugin (plugin_not_found), or it has no such run in the caller’s organization (plugin_job_run_not_found)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'The run has ended already (plugin_job_run_ended)',
    content: problemContent,
  })
  stop(
    @SignedIn() signedIn: SignedInContext,
    // The run id has no format check on purpose: a malformed one answers 404 like an unknown one
    // (not 400), so run ids can't be probed. The service checks the format.
    @Param({ schema: PluginJobRunParams }) { name, run }: PluginJobRunParams,
  ): Promise<PluginJobRun> {
    return this.commands.stop(signedIn, name, run);
  }
}
