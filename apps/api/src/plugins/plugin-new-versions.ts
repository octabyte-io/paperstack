import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { and, eq, ne, notInArray, type SQL } from 'drizzle-orm';
import { AuditRecorder, bySystem } from '../audit/recorder.js';
import { Clock } from '../clock/clock.js';
import { Database, type Transaction } from '../database/database.js';
import { installedPlugins, pluginJobRuns } from '../database/schema/index.js';
import type { Scope } from '../roles/scopes.js';
import type { FoundPlugin } from './plugin-catalogue.js';
import { stopJobRuns } from './plugin-job-stops.js';
import { takeInSettings } from './plugin-settings-take-in.js';
import { PluginsService } from './plugins.service.js';

/**
 * Taking in new plugin versions at api start (ADR 0077): replacing a plugin's folder and
 * restarting is the update, with no Update button. For each plugin found that can run here, every
 * organization whose saved version differs from the folder's, newer or older, takes the folder's
 * in by itself, recorded by System and sent as `plugin.updated`, dropping the scopes that version
 * no longer asks for (ADR 0073) and the saved settings that no longer fit it (ADR 0077), also by
 * System. Its live job runs carry on under the new code, except those of a job it no longer lists,
 * which stop as "Job not in this version" (ADR 0079). A plugin that is held off (its folder missing,
 * can't be read or doesn't fit) keeps its saved version until it is fixed, as does a new version
 * whose code the worker has already found can't be read.
 */
@Injectable()
export class PluginNewVersions implements OnApplicationBootstrap {
  private readonly logger = new Logger('Plugins');

  constructor(
    private readonly plugins: PluginsService,
    private readonly database: Database,
    private readonly recorder: AuditRecorder,
    private readonly clock: Clock,
  ) {}

  private taking: Promise<void> | undefined;

  async onApplicationBootstrap(): Promise<void> {
    await this.takenIn();
  }

  /**
   * Settles once every plugin's folder version has been taken in (at most once per api start), so
   * that what waits on it (the held-off token sweep) judges needs on the versions taken in.
   */
  takenIn(): Promise<void> {
    this.taking ??= this.takeInAll();
    return this.taking;
  }

  /** Takes in the new version of every plugin whose folder has one; a failure never stops start-up. */
  private async takeInAll(): Promise<void> {
    for (const plugin of await this.plugins.readablePlugins()) {
      if (!plugin.fit.fits) continue;
      try {
        await this.takeIn(plugin);
      } catch (error) {
        const { name, version } = plugin.manifest;
        this.logger.error(`Could not take in ${name} ${version}: ${String(error)}`);
      }
    }
  }

  /** Takes in `plugin`'s folder version in every organization that saved another one. */
  private async takeIn(plugin: FoundPlugin): Promise<void> {
    const { name, version } = plugin.manifest;
    const taken = await this.database.db.transaction(async (tx) => {
      // Locked, so that a second api starting at once finds them taken in already.
      const changed = await tx
        .select({
          id: installedPlugins.id,
          organizationId: installedPlugins.organizationId,
          version: installedPlugins.version,
          approvedScopes: installedPlugins.approvedScopes,
        })
        .from(installedPlugins)
        .where(and(eq(installedPlugins.name, name), ne(installedPlugins.version, version)))
        .for('update');
      for (const saved of changed) await this.takeInOne(tx, plugin, saved);
      return changed.length;
    });
    if (taken > 0) {
      this.logger.log(
        `Took in ${name} ${version} in ${String(taken)} organization${taken === 1 ? '' : 's'}`,
      );
    }
  }

  /** Takes in `plugin`'s folder version in one organization, where `saved` was taken in before. */
  private async takeInOne(
    tx: Transaction,
    plugin: FoundPlugin,
    saved: { id: string; organizationId: string; version: string; approvedScopes: Scope[] },
  ): Promise<void> {
    const { name, version, displayName, scopes: asked, settings, jobs } = plugin.manifest;
    const subject = { kind: 'plugin', id: name, name: displayName } as const;
    // The plugin's new migrations already ran on its data as the api started, before this step
    // (ADR 0066).
    const before = saved.approvedScopes;
    // Its reach only ever shrinks by itself: scopes it no longer asks for go at once, while new
    // ones wait for an approval ("Needs approval", worked out from the gap, never saved).
    const approvedScopes = before.filter((scope) => asked.includes(scope));
    const scopesDropped = before.filter((scope) => !asked.includes(scope));
    await tx
      .update(installedPlugins)
      .set({ version, approvedScopes })
      .where(eq(installedPlugins.id, saved.id));
    if (scopesDropped.length > 0) {
      await this.recorder.record(tx, bySystem(saved.organizationId), {
        activity: 'plugin.scopes_dropped',
        subject,
        details: { version, scopesDropped, approvedScopes },
        event: { changes: { approvedScopes: { from: before, to: approvedScopes } } },
      });
    }
    // Saved settings stay only where they still fit the new list (ADR 0077).
    const dropped = await takeInSettings(tx, saved.id, settings ?? []);
    if (Object.keys(dropped).length > 0) {
      await this.recorder.record(tx, bySystem(saved.organizationId), {
        activity: 'plugin.settings_changed',
        subject,
        details: dropped,
      });
    }
    // Live job runs carry on under the new code, but those of a job it no longer lists stop for
    // good (ADR 0079); the version-change entry covers them.
    await stopJobRuns(
      tx,
      and(
        eq(pluginJobRuns.installedPluginId, saved.id),
        notInArray(
          pluginJobRuns.job,
          (jobs ?? []).map(({ key }) => key),
        ),
      ) as SQL,
      { why: 'job_not_in_version', by: null },
      this.clock.now(),
    );
    await this.recorder.record(tx, bySystem(saved.organizationId), {
      activity: 'plugin.version_changed',
      subject,
      details: { from: saved.version, to: version },
      event: { changes: { version: { from: saved.version, to: version } } },
    });
  }
}
