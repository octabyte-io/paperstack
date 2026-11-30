import { Body, Controller, Delete, Get, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiBody, ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds, RespondsNoContent } from '../api-pattern/responds.js';
import { Needs } from '../roles/actions.js';
import { Records } from '../audit/records.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { PluginKeptData } from './plugin-kept-data.js';
import { PluginLifecycle } from './plugin-lifecycle.js';
import {
  ApprovePluginScopesInput,
  DisabledPlugin,
  DisablePluginInput,
  EnablePluginInput,
  Plugin,
  PluginList,
  PluginParams,
  UninstallPluginQuery,
} from './plugins.schemas.js';
import { PluginsService } from './plugins.service.js';

/** The `404 plugin_not_found` answer of every endpoint on one plugin. */
const RespondsPluginNotFound = () =>
  ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'There is no such plugin, or its folder can’t be read (plugin_not_found)',
    content: problemContent,
  });

/** The plugins in the plugins folder, for the Owner and Admins (ADR 0077). */
@InternalEndpoint(
  'Owners and Admins manage plugins in the browser; no token may ever reach plugins.',
)
@Controller('v1/plugins')
export class PluginsController {
  constructor(
    private readonly plugins: PluginsService,
    private readonly lifecycle: PluginLifecycle,
    private readonly keptData: PluginKeptData,
  ) {}

  @Get()
  @Endpoint({
    id: 'listPlugins',
    summary: 'List plugins',
    description:
      'Lists every plugin PaperStack found in its plugins folder when it last started, by name: each with what its manifest says, where it stands in the caller’s organization (`available`, `installed` and off, `enabled`, or `doesnt_fit` when its `paperstack` range leaves out the running `paperstackVersion`), what is saved of it once installed, every plugin it needs (`requires`, each with the range its manifest writes, whether or not that plugin is in the folder), each of those not running in the caller’s organization now (`unmetNeeds`, worked out live, with why: `missing` from the folder, `wrong_version`, `not_installed`, `off` or `held_off`, a hold passing down a chain of needs; a plugin waiting on new scopes’ approval still counts as running; while any is unmet, one that is on is held off as “Needs <plugin>”, hearing no events and running nothing, and comes back by itself once they are met), the plugins installed there that need it (`neededBy`), and every problem. A plugin in a loop of needs (it needs itself through others) can’t be read, with the loop named. A plugin installed in the organization whose folder is gone (`missing`) or can’t be read (`cant_be_read`) is listed too, from what is saved of it: like one that doesn’t fit, it is held off, never run, until its folder is fixed and PaperStack restarted, and keeps its saved switch. An installed plugin lists in `installed.missingSettings` each required setting that is empty (a required secret that can’t be unlocked counts): it can’t be turned on until they are filled in, and one that is on is held off as “Needs settings” meanwhile (it hears no events and runs nothing), coming back by itself once they are saved. Folders that aren’t a working plugin are listed apart in `unreadable`, by folder name, with every problem; two folders holding plugins of the same name are both unreadable. Each plugin uninstalled keeping its data that still keeps some in the organization is listed in `kept`, with its size counted just now, even when its folder is gone: installing it again picks the data up, and `deleteKeptPluginData` deletes it. A plugin added, changed or removed in the folder shows only after PaperStack restarts.',
  })
  @Needs('plugins.manage')
  @Responds(PluginList)
  async list(@SignedIn() signedIn: SignedInContext): Promise<PluginList> {
    return this.keptData.listWithKept(signedIn.membership.organizationId);
  }

  @Get(':name')
  @Endpoint({
    id: 'getPlugin',
    summary: 'Get a plugin',
    description:
      'Answers one plugin by its fixed name, as `listPlugins` lists it. A folder that can’t be read has no plugin to answer, unless the plugin it names is installed in the caller’s organization.',
  })
  @Needs('plugins.manage')
  @Responds(Plugin)
  @RespondsPluginNotFound()
  get(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: PluginParams }) { name }: PluginParams,
  ): Promise<Plugin> {
    return this.plugins.get(signedIn.membership.organizationId, name);
  }

  @Post(':name/install')
  @Endpoint({
    id: 'installPlugin',
    summary: 'Install a plugin',
    description:
      'Installs a plugin in the caller’s organization, off until it is turned on: runs the plugin’s own install step (`onInstall`) in the worker, within 30 seconds, and saves the plugin only if that step succeeds. It is installed whatever the plugins it needs, which `unmetNeeds` lists. A plugin that keeps its own data and isn’t installed in any organization yet first gets it set up: its tables are made by its plugin migrations, all in one go, and a migration that fails refuses the install and keeps nothing of it. Data kept from an earlier install (see `listPlugins`’ `kept`) is picked up as it is, a newer version’s pending migrations run on it first, and a folder older than the data is refused; the `plugin.installed` entry says whether kept data was picked up. Answers the plugin as `getPlugin` does. A step that fails or takes too long, or a worker that isn’t answering, saves nothing, and the answer says why. Only one change to a plugin runs at a time.',
  })
  @Needs('plugins.manage')
  @Records('plugin.installed')
  @Responds(Plugin)
  @RespondsPluginNotFound()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The plugin doesn’t fit this PaperStack (plugin_doesnt_fit), is installed already (plugin_already_installed), its data is newer than its folder (plugin_data_newer), or someone else is changing it (plugin_change_in_progress)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    description:
      'One of the plugin’s migrations failed while its data was set up (plugin_migration_failed), or its install step failed (plugin_step_failed) or took too long (plugin_step_timed_out)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.SERVICE_UNAVAILABLE,
    description: 'The worker isn’t answering (plugin_worker_down)',
    content: problemContent,
  })
  async install(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: PluginParams }) { name }: PluginParams,
  ): Promise<Plugin> {
    await this.lifecycle.install(signedIn, name);
    return this.plugins.get(signedIn.membership.organizationId, name);
  }

  @Post(':name/enable')
  @Endpoint({
    id: 'enablePlugin',
    summary: 'Turn a plugin on',
    description:
      'Turns an installed plugin on in the caller’s organization, approving the scopes it asks for: `approvedScopes` must hold every scope its manifest asks for that isn’t approved yet (all or nothing) and none it doesn’t ask for; scopes approved before, when it was last on, are not asked again. Every plugin it needs must be running in the organization first (see `unmetNeeds`): it is never installed or turned on for the caller. Every required setting must be filled in first (see `getPluginSettings`). Runs the plugin’s own turn-on step (`onEnable`) in the worker, within 30 seconds, and saves the switch and the approval only if that step succeeds. Answers the plugin as `getPlugin` does. A step that fails or takes too long, or a worker that isn’t answering, changes nothing, and the answer says why. Only one change to a plugin runs at a time.',
  })
  @Needs('plugins.manage')
  @Records('plugin.enabled')
  @Responds(Plugin)
  @RespondsPluginNotFound()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The plugin doesn’t fit this PaperStack (plugin_doesnt_fit), isn’t installed (plugin_not_installed), is on already (plugin_already_enabled), is held off because its folder is missing or can’t be read (plugin_held_off), needs a plugin that isn’t running in the organization (plugin_needs_plugins, with `needs` listing every one and why, checked before settings and approval), has a required setting empty, a required secret that can’t be unlocked counting as empty (plugin_needs_settings, with `settings` listing their keys), or someone else is changing it (plugin_change_in_progress)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    description:
      'The approval leaves out a scope the plugin asks for, or names one it doesn’t (plugin_scopes_not_approved), or the plugin’s turn-on step failed (plugin_step_failed) or took too long (plugin_step_timed_out)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.SERVICE_UNAVAILABLE,
    description: 'The worker isn’t answering (plugin_worker_down)',
    content: problemContent,
  })
  async enable(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: PluginParams }) { name }: PluginParams,
    @Body({ schema: EnablePluginInput }) input: EnablePluginInput,
  ): Promise<Plugin> {
    await this.lifecycle.enable(signedIn, name, input);
    return this.plugins.get(signedIn.membership.organizationId, name);
  }

  @Post(':name/approve-scopes')
  @Endpoint({
    id: 'approvePluginScopes',
    summary: 'Approve a plugin’s new scopes',
    description:
      'Approves the scopes an installed plugin’s version asks for that aren’t approved yet (“Needs approval”): a new version asking for more keeps running on its old approval, refused (`403 insufficient_scope`) whatever needs a new scope, until they are approved. `approvedScopes` must hold every scope its manifest asks for that isn’t approved yet (all or nothing) and none it doesn’t ask for. They take effect at once, on or off, and no step of the plugin’s own runs. Answers the plugin as `getPlugin` does. Only one change to a plugin runs at a time.',
  })
  @Needs('plugins.manage')
  @Records('plugin.scopes_approved')
  @Responds(Plugin)
  @RespondsPluginNotFound()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The plugin doesn’t fit this PaperStack (plugin_doesnt_fit), isn’t installed (plugin_not_installed), has every scope it asks for approved already (plugin_nothing_to_approve), is held off because its folder is missing or can’t be read (plugin_held_off), or someone else is changing it (plugin_change_in_progress)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.UNPROCESSABLE_ENTITY,
    description:
      'The approval leaves out a scope the plugin asks for, or names one it doesn’t (plugin_scopes_not_approved)',
    content: problemContent,
  })
  async approveScopes(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: PluginParams }) { name }: PluginParams,
    @Body({ schema: ApprovePluginScopesInput }) input: ApprovePluginScopesInput,
  ): Promise<Plugin> {
    await this.lifecycle.approveScopes(signedIn, name, input);
    return this.plugins.get(signedIn.membership.organizationId, name);
  }

  @Post(':name/disable')
  @Endpoint({
    id: 'disablePlugin',
    summary: 'Turn a plugin off',
    description:
      'Turns a plugin off in the caller’s organization, which always works: the plugin is saved as off, then its own clean-up step (`onDisable`) runs in the worker, within 30 seconds. Answers the plugin as `getPlugin` does, with a `warning` when the clean-up step failed, took too long or couldn’t run because the worker isn’t answering; the plugin is off all the same. A held-off plugin (one that doesn’t fit, or whose folder is missing or can’t be read) is turned off without running its clean-up step. Its approved scopes are kept, so turning it on again asks nothing new. While plugins running in the organization need it, directly or down a chain (see `neededBy`), it is refused, naming every one, unless `holdOffDependents` is sent as `true`: then each of them is held off at once (“Needs <plugin>”), its tokens ended, its events dropped and its job runs waiting, with none of its own steps run and its switch left on, so it comes back by itself once this plugin runs again. Sending `holdOffDependents` when none needs it changes nothing. Only one change to a plugin runs at a time.',
  })
  @Needs('plugins.manage')
  @Records('plugin.disabled')
  // The body may be left out: it only carries `holdOffDependents`.
  @ApiBody({ required: false })
  @Responds(DisabledPlugin)
  @RespondsPluginNotFound()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The plugin isn’t installed (plugin_not_installed), is off already (plugin_already_disabled), is needed by plugins running in the organization and `holdOffDependents` wasn’t sent (plugin_is_needed, with `dependents` listing every one down the chain; nothing changed), or someone else is changing it (plugin_change_in_progress)',
    content: problemContent,
  })
  async disable(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: PluginParams }) { name }: PluginParams,
    @Body({ schema: DisablePluginInput }) input: DisablePluginInput,
  ): Promise<DisabledPlugin> {
    const { warning } = await this.lifecycle.disable(signedIn, name, input);
    return { plugin: await this.plugins.get(signedIn.membership.organizationId, name), warning };
  }

  @Delete(':name')
  @Endpoint({
    id: 'uninstallPlugin',
    summary: 'Uninstall a plugin',
    description:
      'Uninstalls a plugin that is off from the caller’s organization, held off or not (so even one whose folder is gone), once no plugin installed there (on or off) needs it: there is no forcing it, so a dependent plugin is never left stranded. Runs none of the plugin’s own steps. Its approved scopes, settings and tokens go with it, so installing it again starts fresh and turning it on asks for the approval again; its audit history stays. Its own data is kept as it is (`data=keep`, the default), or the organization’s rows are deleted for good (`data=delete`); a plugin that keeps no data (no tables, or no rows of the organization’s in them) has none to keep or delete. Only one change to a plugin runs at a time.',
  })
  @Needs('plugins.manage')
  @Records('plugin.uninstalled')
  @RespondsNoContent()
  @RespondsPluginNotFound()
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The plugin isn’t installed (plugin_not_installed), is on and must be turned off first (plugin_enabled), is needed by plugins installed in the organization, on or off, which must be uninstalled first (plugin_has_dependents, listing them in `dependents`), or someone else is changing it (plugin_change_in_progress)',
    content: problemContent,
  })
  async uninstall(
    @SignedIn() signedIn: SignedInContext,
    @Param({ schema: PluginParams }) { name }: PluginParams,
    @Query({ schema: UninstallPluginQuery }) { data }: UninstallPluginQuery,
  ): Promise<void> {
    return this.lifecycle.uninstall(signedIn, name, data);
  }
}
