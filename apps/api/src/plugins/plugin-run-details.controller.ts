import { Readable } from 'node:stream';
import {
  Controller,
  Get,
  HttpStatus,
  Logger,
  Param,
  Post,
  Res,
  type StreamableFile,
} from '@nestjs/common';
import { ApiProduces, ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { servedFileHeaders } from '../api-pattern/served-file-headers.js';
import { type StoredFileResponse, streamStoredFile } from '../api-pattern/stream-stored-file.js';
import { Records, RecordsNothing } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { failedItemsCsv } from './failed-items-csv.js';
import { PluginJobRun, PluginJobRunDetails, PluginJobRunParams } from './plugin-jobs.schemas.js';
import { PluginRunDetails } from './plugin-run-details.js';

const runNotFoundResponse = ApiResponse({
  status: HttpStatus.NOT_FOUND,
  description:
    'There is no such plugin (plugin_not_found), or it has no such run in the caller’s organization (plugin_job_run_not_found)',
  content: problemContent,
});

/** A job run's details panel on its plugin's page in Settings → Plugins (ADR 0075). */
@InternalEndpoint(
  'A run’s details and "Try the failed ones again" are for a person in the browser; no token may read or retry plugin jobs.',
)
@Controller('v1/plugins')
export class PluginRunDetailsController {
  private readonly logger = new Logger('Plugins');

  constructor(private readonly details: PluginRunDetails) {}

  @Get(':name/runs/:run')
  @Endpoint({
    id: 'getPluginJobRun',
    summary: 'Get a plugin job run',
    description:
      'Reads one job run of a plugin in the caller’s organization for its details panel: its facts, how it started (a retry names the run it tries again), why it stopped if it did, and its first 100 failed items with their errors, in the order they ran. Its failed count says how many failed in all; the CSV download holds them all.',
  })
  @Needs('plugins.manage')
  @Responds(PluginJobRunDetails)
  @runNotFoundResponse
  read(
    @SignedIn() signedIn: SignedInContext,
    // The run id has no format check on purpose: a malformed one answers 404 like an unknown one
    // (not 400), so run ids can't be probed. The service checks the format.
    @Param({ schema: PluginJobRunParams }) { name, run }: PluginJobRunParams,
  ): Promise<PluginJobRunDetails> {
    return this.details.read(signedIn.membership.organizationId, name, run);
  }

  @Get(':name/runs/:run/failed-items/download')
  @Endpoint({
    id: 'downloadPluginJobRunFailedItems',
    summary: 'Download a plugin job run’s failed items',
    description:
      "Sends every failed item of a job run of a plugin in the caller’s organization as a CSV file to save, in the order they ran: a header line `item,error`, then each item’s id and error, every field quoted. A field a spreadsheet would read as a formula starts with `'`.",
  })
  @Needs('plugins.manage')
  @RecordsNothing()
  @ApiProduces('text/csv')
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The failed items, as CSV',
    content: { 'text/csv': { schema: { type: 'string' } } },
  })
  @runNotFoundResponse
  async failedItems(
    @SignedIn() signedIn: SignedInContext,
    // The run id has no format check on purpose: a malformed one answers 404 like an unknown one
    // (not 400), so run ids can't be probed. The service checks the format.
    @Param({ schema: PluginJobRunParams }) { name, run }: PluginJobRunParams,
    @Res({ passthrough: true }) response: StoredFileResponse,
  ): Promise<StreamableFile> {
    const batches = await this.details.allFailedItems(
      signedIn.membership.organizationId,
      name,
      run,
    );
    return streamStoredFile(response, {
      stream: Readable.from(failedItemsCsv(batches)),
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${name}-failed-items-${run}.csv"`,
        ...servedFileHeaders,
        'cache-control': 'private, no-store',
      },
      describedAs: `Failed items of job run ${run}`,
      logger: this.logger,
    });
  }

  @Post(':name/runs/:run/retry')
  @Endpoint({
    id: 'retryPluginJobRun',
    summary: 'Try a plugin job run’s failed items again',
    description:
      'Starts a new job run of the same job with only the failed items of a run that ended, in the order they ran, and its original input, started by the caller as a retry of that run, and answers it waiting. The old run stays as it was. A plugin that is off, or can’t run its commands, starts none; nor does a run still waiting or running, one with no failed items, or one whose retry is still waiting or running.',
  })
  @Needs('plugins.manage')
  @Records('plugin.failed_items_retried')
  @Responds(PluginJobRun)
  @runNotFoundResponse
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The plugin isn’t installed (plugin_not_installed), is off (plugin_off), doesn’t fit this PaperStack (plugin_doesnt_fit), is held off (plugin_held_off), needs a plugin that isn’t running in the organization (plugin_needs_plugins, with `needs` listing every one and why, checked before settings), has a required setting empty (plugin_needs_settings, with `settings`); or the run is still waiting or running (plugin_job_run_live), is of a job this version no longer lists (plugin_job_not_in_version), has no failed items (plugin_job_run_no_failures) or its retry is still waiting or running (plugin_job_run_retrying); or the plugin has 1,000 runs waiting or running in the organization already (plugin_too_many_runs, “Too many runs waiting”)',
    content: problemContent,
  })
  retry(
    @SignedIn() signedIn: SignedInContext,
    // The run id has no format check on purpose: a malformed one answers 404 like an unknown one
    // (not 400), so run ids can't be probed. The service checks the format.
    @Param({ schema: PluginJobRunParams }) { name, run }: PluginJobRunParams,
  ): Promise<PluginJobRun> {
    return this.details.retry(signedIn, name, run);
  }
}
