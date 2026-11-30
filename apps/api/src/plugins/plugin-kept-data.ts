import { HttpStatus, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { ProblemException } from '../api-pattern/problem.js';
import { AuditRecorder } from '../audit/recorder.js';
import { Database } from '../database/database.js';
import { installedPlugins } from '../database/schema/index.js';
import type { SignedInContext } from '../sessions/signed-in.js';
import { PluginCatalogue } from './plugin-catalogue.js';
import { changingPlugin } from './plugin-change-lock.js';
import { PluginData } from './plugin-data.js';
import { PluginDataSizes } from './plugin-data-size.js';
import type { KeptPluginData } from './plugin-data-size.schemas.js';
import type { PluginList } from './plugins.schemas.js';
import { PluginsService } from './plugins.service.js';

/**
 * Kept data (ADR 0082): the plugin data an organization still has of a plugin it uninstalled
 * keeping its data, with or without the plugin's folder. Worked out afresh each time from the
 * plugin schemas and the organization's rows in them: a plugin not installed in the organization
 * whose tables hold some of its rows has data kept there. Installing the plugin again picks it up
 * (see `PluginData.settingUp`); deleting it later is its own step, here.
 */
@Injectable()
export class PluginKeptData {
  constructor(
    private readonly database: Database,
    private readonly catalogue: PluginCatalogue,
    private readonly plugins: PluginsService,
    private readonly pluginData: PluginData,
    private readonly sizes: PluginDataSizes,
    private readonly recorder: AuditRecorder,
  ) {}

  /** The plugins organization `organizationId` sees, as `PluginsService.list` lists them, with its kept data. */
  async listWithKept(organizationId: string): Promise<PluginList> {
    const [list, kept] = await Promise.all([
      this.plugins.list(organizationId),
      this.list(organizationId),
    ]);
    return { ...list, kept };
  }

  /**
   * Each plugin with data kept in `organizationId`, by name: its display name (its manifest's, else
   * the last one its entries name) and the data's size, counted just now.
   */
  async list(organizationId: string): Promise<KeptPluginData[]> {
    const installed = new Set(
      (
        await this.database.db
          .select({ name: installedPlugins.name })
          .from(installedPlugins)
          .where(eq(installedPlugins.organizationId, organizationId))
      ).map(({ name }) => name),
    );
    const candidates = (await this.pluginData.withSchemas()).filter((name) => !installed.has(name));
    const kept = await Promise.all(
      candidates.map(async (name) => ({
        name,
        displayName: await this.displayNameOf(organizationId, name),
        data: await this.sizes.measure(organizationId, name),
      })),
    );
    return kept.filter(({ data }) => data.records > 0).sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Deletes the data plugin `name` kept in the caller's organization for good ("Delete data" on its
   * Kept row), under the plugin's change lock: the organization's rows go from every table of its
   * schema as `PluginData.deleting` says, with the `plugin.data_deleted` entry and event, in one
   * go; no plugin code runs. A plugin installed there is refused (`409 plugin_already_installed`),
   * as uninstalling it is how its data is deleted; one with no data kept there is `404
   * plugin_not_found`.
   */
  async delete(signedIn: SignedInContext, name: string): Promise<void> {
    const { organizationId } = signedIn.membership;
    await changingPlugin(this.database, organizationId, name, async () => {
      const displayName = await this.displayNameOf(organizationId, name);
      if (await this.plugins.saved(organizationId, name)) {
        throw new ProblemException(
          HttpStatus.CONFLICT,
          'plugin_already_installed',
          `${displayName} is installed, so its data isn’t kept: uninstall it to delete its data.`,
        );
      }
      const { records } = await this.sizes.of(organizationId, name);
      await this.pluginData.deleting(organizationId, name, (deleteRows) =>
        this.database.db.transaction(async (tx) => {
          await this.recorder.record(tx, signedIn, {
            activity: 'plugin.data_deleted',
            subject: { kind: 'plugin', id: name, name: displayName },
            details: { records },
            event: {},
          });
          await deleteRows();
        }),
      );
    });
  }

  /** Plugin `name`'s display name: its manifest's, else the last one its entries name. */
  private async displayNameOf(organizationId: string, name: string): Promise<string> {
    return (
      this.catalogue.find(name)?.manifest.displayName ??
      this.plugins.lastDisplayName(organizationId, name)
    );
  }
}
