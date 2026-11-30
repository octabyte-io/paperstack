// Upgrading plugin data at api start (ADR 0066): replacing a plugin's folder and restarting is the
// update, so as the api starts, after core's migrations and the plugin login repair and under the
// same lock, each installed plugin's new migrations run on its data. One bad plugin never takes
// PaperStack down: it alone is held off, and the api still starts.
import { errorText } from '../logging/logged-error.js';
import { HttpStatus, Logger } from '@nestjs/common';
import { PluginMigrationFailedError } from '@paperstack/plugin-data';
import type pg from 'pg';
import { ProblemException } from '../api-pattern/problem.js';
import type { SecretsKey } from '../secrets/secrets.js';
import type { PluginCatalogue } from './plugin-catalogue.js';
import {
  makePluginSchema,
  pluginLoginsOf,
  pluginLoginUrl,
  pluginSchemaExists,
  pluginSchemaOf,
} from './plugin-logins.js';
import { dataStandingOf, runPluginMigrations } from './plugin-migrations.js';

/**
 * Why a plugin found in the plugins folder is held off because of its data: its update failed (a
 * migration failed, so none of the new ones were kept), or its data is newer than its folder (an
 * older folder was put back). Either lasts until PaperStack restarts with a folder that fits.
 */
export interface DataHold {
  readonly state: 'update_failed' | 'data_newer';
  /** What the admin is told: a failed migration's own error included, never any other. */
  readonly problem: string;
}

const logger = new Logger('Plugins');

/** The plugins held off by their data as this api started, by name. */
export class PluginDataHolds {
  constructor(private readonly holds: ReadonlyMap<string, DataHold> = new Map()) {}

  /** Why plugin `name` is held off by its data, if it is. */
  of(name: string): DataHold | undefined {
    return this.holds.get(name);
  }

  /**
   * Says in the log, in one line, which plugins are held off and why, in the words Settings →
   * Plugins shows: "1 plugin is held off: auto-tag (Update failed). See Settings → Plugins." Says
   * nothing when none is. The api says it at the end of a real upgrade of the database only.
   */
  tell(): void {
    if (this.holds.size === 0) return;
    const held = [...this.holds]
      .map(([name, { state }]) => `${name} (${holdLabels[state]})`)
      .join(', ');
    const count = this.holds.size === 1 ? '1 plugin is' : `${String(this.holds.size)} plugins are`;
    logger.warn(`${count} held off: ${held}. See Settings → Plugins.`);
  }
}

/** How Settings → Plugins, `paperstack plugin list` and the log name each hold. */
export const holdLabels: Record<DataHold['state'], string> = {
  update_failed: 'Update failed',
  data_newer: 'Data is newer than this plugin',
};

/** `409 plugin_data_newer`: plugin `displayName`'s data is newer than its folder, so no install. */
export const dataNewerRefusal = (displayName: string) =>
  new ProblemException(
    HttpStatus.CONFLICT,
    'plugin_data_newer',
    `${displayName}’s data is newer than this plugin, so it can’t be installed from this folder.`,
  );

/** The problem of a plugin whose data is newer than its folder. */
export const dataNewerProblem =
  'Its data is newer than this plugin: put back the newer folder and restart PaperStack';

/**
 * On `client` (core's own login, holding the migrations' lock), at `databaseUrl`: runs, one by one
 * in name order, the pending migrations of every plugin of `catalogue` installed in at least one
 * organization that fits, each in its own transaction as the plugin's owner login (whose password
 * comes from `key`) with the checks of an install. A plugin that kept no data before gets its
 * schema and logins first. Answers the plugins held off: those whose migration failed (rolled
 * back, so their data is as it was) and those whose data is newer than their folder (never
 * touched).
 */
export async function upgradePluginData(
  client: pg.Client,
  {
    databaseUrl,
    key,
    catalogue,
  }: { databaseUrl: string; key: SecretsKey; catalogue: PluginCatalogue },
): Promise<PluginDataHolds> {
  const { rows } = await client.query<{ name: string }>(
    'SELECT DISTINCT name FROM installed_plugins ORDER BY name',
  );
  const holds = new Map<string, DataHold>();
  for (const { name } of rows) {
    const plugin = catalogue.find(name);
    // One missing, unreadable or not fitting is held off already, and keeps its data as it is.
    if (!plugin?.fit.fits) continue;
    const schema = pluginSchemaOf(name);
    try {
      if (!(await pluginSchemaExists(client, schema))) {
        if (plugin.migrations.length === 0) continue;
        await makePluginSchema(client, name, key);
      }
      const standing = await dataStandingOf(
        (text) => client.query(text),
        schema,
        plugin.migrations,
      );
      if (standing === 'newer') {
        logger.warn(`The plugin ${name} is held off: its data is newer than this plugin`);
        holds.set(name, { state: 'data_newer', problem: dataNewerProblem });
        continue;
      }
      if (standing === 'up_to_date') continue;
      const ran = await runPluginMigrations(
        pluginLoginUrl(databaseUrl, name, 'owner', key),
        { schema, plainLogin: pluginLoginsOf(name).plain },
        plugin.migrations,
      );
      logger.log(`Upgraded the data of plugin ${name}: ${String(ran)} migrations run`);
    } catch (error) {
      logger.error(
        `The plugin ${name} is held off: the update of its data failed: ${errorText(error)}`,
      );
      // Only a plugin's own migration may show its error, as it is about the plugin's own SQL.
      const why =
        error instanceof PluginMigrationFailedError
          ? `: ${error.message}. Put in a fixed folder and restart PaperStack`
          : '; the api log says why. Fix that and restart PaperStack';
      holds.set(name, {
        state: 'update_failed',
        problem: `The update of its data failed, so its data is as it was${why}`,
      });
    }
  }
  return new PluginDataHolds(holds);
}
