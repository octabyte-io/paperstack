import { Injectable, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { Database } from '../database/database.js';
import { installedPlugins } from '../database/schema/index.js';
import { PluginNewVersions } from './plugin-new-versions.js';
import { PluginScreens } from './plugin-screens.js';
import { PluginTokens } from './plugin-tokens.js';
import { PluginsService } from './plugins.service.js';

/**
 * A held-off plugin holds no token (ADR 0077). Whether its folder holds a plugin off, and whether
 * the plugins it needs run, change as the plugins folder is read again and new versions are taken
 * in, as the api starts: so then, once every new version is taken in and before the api answers
 * any call, every token ends of an installed plugin whose folder is missing, can't be read or no
 * longer fits this PaperStack, or that is on and held off for a need ("Needs <plugin>"), each in
 * its own organization. A hold that comes and goes live ("Needs settings", "Needs <plugin>")
 * ends no token: each call with one is turned away while its plugin is held off in its
 * organization, and works again once the hold is lifted.
 */
@Injectable()
export class HeldOffPluginTokens implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly database: Database,
    private readonly plugins: PluginsService,
    private readonly tokens: PluginTokens,
    private readonly newVersions: PluginNewVersions,
    private readonly screens: PluginScreens,
  ) {}

  onModuleInit(): void {
    this.tokens.refuseHeldOff(async (plugin) => {
      const { heldOff, heldByFolder } = await this.plugins.running.of(this.database.db, plugin);
      return heldOff && !heldByFolder;
    });
    this.screens.judgeRunning(
      async (plugin) => (await this.plugins.running.of(this.database.db, plugin)).runs,
    );
  }

  async onApplicationBootstrap(): Promise<void> {
    // Needs are judged on the versions taken in, never on those about to be replaced.
    await this.newVersions.takenIn();
    const installed = await this.database.db
      .select({
        id: installedPlugins.id,
        organizationId: installedPlugins.organizationId,
        name: installedPlugins.name,
        enabled: installedPlugins.enabled,
      })
      .from(installedPlugins);
    const standings = await this.plugins.running.each(this.database.db, installed);
    const heldOff = installed
      .filter((row, index) => {
        const standing = standings[index];
        return (
          standing?.heldByFolder === true || (row.enabled && (standing?.unmetNeeds.length ?? 0) > 0)
        );
      })
      .map(({ id }) => id);
    await this.tokens.end(this.database.db, heldOff);
  }
}
