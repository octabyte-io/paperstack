import { Body, Controller, Get, HttpStatus, Param, Patch } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { Endpoint } from '../api-pattern/endpoint.js';
import { InternalEndpoint } from '../api-pattern/internal-endpoint.js';
import { problemContent } from '../api-pattern/problem.js';
import { Responds } from '../api-pattern/responds.js';
import { Records } from '../audit/records.js';
import { Needs } from '../roles/actions.js';
import { SignedIn, type SignedInContext } from '../sessions/signed-in.js';
import { PluginSettings, SavePluginSettingsInput } from './plugin-settings.schemas.js';
import { PluginSettingsService } from './plugin-settings.service.js';

/** The settings of a plugin installed in the caller's organization, for the Owner and Admins. */
@InternalEndpoint(
  'Owners and Admins set plugins up in the browser; no token may ever reach plugin settings.',
)
@Controller('v1/plugins/:name/settings')
export class PluginSettingsController {
  constructor(private readonly settings: PluginSettingsService) {}

  @Get()
  @Endpoint({
    id: 'getPluginSettings',
    summary: 'Get a plugin’s settings',
    description:
      'Answers the settings of a plugin installed in the caller’s organization (on or off), in the order its manifest lists them: each with its kind, label, help and whether it is required. A plain setting adds its limits or options, its `default`, and the `value` saved in the organization, or `null` when none is and the default applies. A secret is never answered, not even in part: it has only a `state`, `set` (with `setAt` and `setBy`), `notSet`, or `unreadable` when its stored value can’t be opened with the install’s secrets keys. `missingRequired` names every required setting with neither a saved value nor a default, and every required secret that isn’t set or can’t be read. While the plugin’s folder is missing or can’t be read there is no settings list to answer, so `settings` is empty.',
  })
  @Needs('plugins.manage')
  @Responds(PluginSettings)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'No plugin of that name is installed in the organization (plugin_not_found)',
    content: problemContent,
  })
  read(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema, as with getPlugin: any name no plugin has answers 404 alike.
    @Param('name') name: string,
  ): Promise<PluginSettings> {
    return this.settings.read(signedIn.membership.organizationId, name);
  }

  @Patch()
  @Endpoint({
    id: 'savePluginSettings',
    summary: 'Save a plugin’s settings',
    description:
      'Saves settings of a plugin installed in the caller’s organization, on or off, all or nothing: `settings` maps each key to its new value, or to `null` to clear it back to its default; a secret (at most 4,096 characters) is stored locked, replacing what was set, and `null` clears it; empty or blank text counts as `null`, and a key left out stays as it is. Every value is checked against its setting’s kind and limits, and a required setting with no default can’t be cleared; every problem is listed at once, each under `settings.<key>`. Answers the settings as `getPluginSettings` does. Two saves at once each keep what they sent, the later one winning on a key both sent.',
  })
  @Needs('plugins.manage')
  @Records('plugin.settings_changed')
  @Responds(PluginSettings)
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'No plugin of that name is installed in the organization (plugin_not_found)',
    content: problemContent,
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description:
      'The plugin doesn’t fit this PaperStack (plugin_doesnt_fit), or its folder is missing or can’t be read (plugin_held_off), so no save can be checked against its manifest',
    content: problemContent,
  })
  save(
    @SignedIn() signedIn: SignedInContext,
    // No Zod schema, as with getPlugin.
    @Param('name') name: string,
    @Body({ schema: SavePluginSettingsInput }) input: SavePluginSettingsInput,
  ): Promise<PluginSettings> {
    return this.settings.save(signedIn, name, input.settings);
  }
}
