import { Controller, Delete, Get, HttpStatus, Param } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Needs } from '../roles/actions.js';
import { Records } from '../audit/records.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { PluginDataSize } from './plugin-data-size.schemas.js';
import { PluginDataSizes } from './plugin-data-size.js';
import { PluginKeptData } from './plugin-kept-data.js';
import { PluginParams } from './plugins.schemas.js';

/**
 * The data a plugin keeps in the caller's organization, installed or kept after uninstalling it
 * (ADR 0082), for the Owner and Admins: how much, and deleting what is kept.
 */
@InternalEndpoint(
  'Owners and Admins see and delete a plugin’s data in the browser; no token may ever reach plugins.',
)
@Controller('v1/plugins/:name/data')
export class PluginDataController {
  constructor(
    private readonly sizes: PluginDataSizes,
    private readonly kept: PluginKeptData,
  ) {}

  @Get()
  @Endpoint({
    id: 'getPluginDataSize',
    summary: 'Get how much data a plugin keeps',
    description:
      'Answers how much data a plugin installed in the caller’s organization (on, off or held off), or uninstalled from it with its data kept (even with its folder gone), keeps there, counted afresh on each call: whether it has tables at all (`hasTables`; without any it keeps no data), the organization’s records in all of them and in each, with a readable name made from each table’s name, and their size on disk in MB on a self-hosted install. On PaperStack Cloud a plugin’s tables are shared with other organizations, so `sizeMb` is `null` there, never estimated.',
  })
  @Needs('plugins.manage')
  @Responds(PluginDataSize)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description:
      'No plugin of that name is installed in the organization or has data kept there (plugin_not_found)',
    content: problemContent,
  })
  get(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema, as with getPlugin: any name no plugin has answers 404 alike.
    @Param('name') name: string,
  ): Promise<PluginDataSize> {
    return this.sizes.of(signedIn.membership.organizationId, name);
  }

  @Delete()
  @Endpoint({
    id: 'deleteKeptPluginData',
    summary: 'Delete a plugin’s kept data',
    description:
      'Deletes for good the data a plugin uninstalled keeping its data still keeps in the caller’s organization (“Delete data” on its Kept row), even with its folder gone: the organization’s rows go from every one of its tables at once, and no step of the plugin’s own runs. There is no undo; the browser asks for the plugin’s name to be typed first. On a self-hosted install, data that no organization keeps any more is removed altogether. Only one change to a plugin runs at a time.',
  })
  @Needs('plugins.manage')
  @Records('plugin.data_deleted')
  @RespondsNoContent()
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'The plugin has no data kept in the organization (plugin_not_found)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The plugin is installed, so its data is deleted by uninstalling it (plugin_already_installed), or someone else is changing it (plugin_change_in_progress)',
    content: problemContent,
  })
  delete(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: PluginParams }) { name }: PluginParams,
  ): Promise<void> {
    return this.kept.delete(signedIn, name);
  }
}
