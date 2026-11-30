import { Injectable, Logger } from '@nestjs/common';
import { runValueOf } from '@octabyte-io/paperstack-plugin-sdk/core';
import { eq } from 'drizzle-orm';
import { Database, type Queryable } from '../database/database.js';
import { pluginSettings } from '../database/schema/index.js';
import { Secrets, unreadable } from '../secrets/secrets.js';
import type { FoundPlugin } from './plugin-catalogue.js';
import { installedPluginOf, unlockedSecretsOf } from './plugin-secret-rows.js';

/**
 * One value of `ctx.settings`: text and secrets are strings, numbers numbers, toggles booleans,
 * and multi_select lists of option values.
 */
type RunSettingValue = string | number | boolean | string[];

/**
 * A run's settings as the worker hands them to the plugin's own process in the run's message
 * (ADR 0074): each value by key (a missing one left out) and which keys are secrets, so the runner
 * shows them as `[secret]` when printed.
 */
export interface SettingsHandOver {
  values: Record<string, RunSettingValue>;
  secrets: string[];
}

/** The values saved for installed plugin `installedPluginId`, by key (never defaults). */
export async function savedValuesOf(
  db: Queryable,
  installedPluginId: string,
): Promise<Map<string, unknown>> {
  const rows = await db
    .select({ key: pluginSettings.key, value: pluginSettings.value })
    .from(pluginSettings)
    .where(eq(pluginSettings.installedPluginId, installedPluginId));
  return new Map(rows.map(({ key, value }) => [key, value]));
}

/**
 * The worker's reader of a plugin's settings for one run (ADR 0060, ADR 0074): read afresh from
 * the database right before each hook, event handler or job step, never cached, with its secrets
 * unlocked only for that plugin in that organization.
 */
@Injectable()
export class PluginRunSettings {
  private readonly logger = new Logger('Plugins');

  constructor(
    private readonly database: Database,
    private readonly secrets: Secrets,
  ) {}

  /**
   * `plugin`'s settings in `organizationId`, one entry per key of its manifest's list: the saved
   * value when it still fits the manifest, else the default, else missing (a toggle with neither
   * is `false`). A secret that can't be unlocked is left missing, with one warning naming it.
   * A plugin not installed there (as while `onInstall` runs) has only its defaults.
   */
  async of(plugin: FoundPlugin, organizationId: string): Promise<SettingsHandOver> {
    const { name } = plugin.manifest;
    const list = plugin.manifest.settings ?? [];
    const owner = await installedPluginOf(this.database.db, organizationId, name);
    const saved = owner
      ? await savedValuesOf(this.database.db, owner.id)
      : new Map<string, unknown>();
    const unlocked = owner
      ? await unlockedSecretsOf(this.database.db, this.secrets, owner)
      : new Map<string, never>();
    const values: Record<string, RunSettingValue> = {};
    const secrets: string[] = [];
    for (const setting of list) {
      if (setting.type === 'secret') {
        const secret = unlocked.get(setting.key);
        if (secret === unreadable) {
          this.logger.warn(
            `The setting ${setting.label} (${setting.key}) of the plugin ${name} in organization ${organizationId} can’t be unlocked, so it runs without it.`,
          );
        } else if (secret !== undefined && secret !== '') {
          values[setting.key] = secret;
          secrets.push(setting.key);
        }
        continue;
      }
      const filled = runValueOf(setting, saved.get(setting.key));
      if (filled !== undefined) values[setting.key] = filled;
    }
    return { values, secrets };
  }
}
