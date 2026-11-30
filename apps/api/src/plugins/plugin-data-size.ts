import { Inject, Injectable } from '@nestjs/common';
import { organizationSetting } from '@octabyte-io/paperstack-plugin-sdk/data';
import { and, eq } from 'drizzle-orm';
import pg from 'pg';
import { Database } from '../database/database.js';
import { installedPlugins } from '../database/schema/index.js';
import {
  INSTALL_KIND,
  type InstallKind,
  PLUGIN_DATA_SETTINGS,
  PluginData,
  type PluginDataSettings,
  type PluginTable,
  pluginTablesOf,
} from './plugin-data.js';
import { pluginLoginUrl, pluginSchemaOf } from './plugin-logins.js';
import type { PluginDataSize } from './plugin-data-size.schemas.js';
import { notFound } from './plugins.service.js';

const bytesPerMb = 1024 * 1024;

/** `bytes` in MB, to two decimals. */
const mbOf = (bytes: number) => Math.round((bytes / bytesPerMb) * 100) / 100;

/** A readable name made from table name `name`: `tagged_documents` → "Tagged documents". */
function labelOf(name: string): string {
  const words = name.replaceAll(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * How much plugin data (ADR 0062) a plugin keeps for one organization, counted fresh on each
 * request (no job, no saved counts), each part on one short connection of its own: the records
 * as the plugin's plain login with the organization set, so exactly what the plugin itself sees;
 * the size as core's own login.
 */
@Injectable()
export class PluginDataSizes {
  constructor(
    private readonly database: Database,
    @Inject(PLUGIN_DATA_SETTINGS) private readonly settings: PluginDataSettings,
    @Inject(INSTALL_KIND) private readonly installKind: InstallKind,
    private readonly pluginData: PluginData,
  ) {}

  /**
   * How much data plugin `name` keeps in organization `organizationId`, as {@link measure} counts
   * it, while it is installed there or has data kept there (ADR 0082); `404 plugin_not_found`
   * otherwise.
   */
  async of(organizationId: string, name: string): Promise<PluginDataSize> {
    const [installed] = await this.database.db
      .select({ id: installedPlugins.id })
      .from(installedPlugins)
      .where(
        and(eq(installedPlugins.organizationId, organizationId), eq(installedPlugins.name, name)),
      );
    if (installed) return this.measure(organizationId, name);
    // Any name no plugin schema has answers 404 alike, before it names a schema.
    if (!(await this.pluginData.withSchemas()).includes(name)) throw notFound();
    const size = await this.measure(organizationId, name);
    if (size.records === 0) throw notFound();
    return size;
  }

  /**
   * How much data plugin `name` keeps in organization `organizationId`: its tables (none when it
   * has no schema), the organization's records in each, and the size in MB of each table and in
   * all on a self-hosted install (`null` on PaperStack Cloud, never estimated).
   */
  async measure(organizationId: string, name: string): Promise<PluginDataSize> {
    const found = await this.tablesOf(name);
    const records = await this.recordsIn(organizationId, name, found);
    const sized = this.installKind === 'self_hosted';
    const tables = found.map((table, idx) => ({
      name: table.name,
      label: labelOf(table.name),
      records: records[idx] ?? 0,
      sizeMb: sized ? mbOf(table.bytes) : null,
    }));
    return {
      hasTables: tables.length > 0,
      records: tables.reduce((sum, table) => sum + table.records, 0),
      sizeMb:
        sized && tables.length > 0
          ? mbOf(found.reduce((sum, table) => sum + table.bytes, 0))
          : null,
      tables,
    };
  }

  /** The tables in plugin `name`'s schema, as {@link pluginTablesOf} finds them as core's own login. */
  private async tablesOf(name: string): Promise<PluginTable[]> {
    const client = new pg.Client({ connectionString: this.settings.databaseUrl });
    await client.connect();
    try {
      return await pluginTablesOf(client, name);
    } finally {
      await client.end();
    }
  }

  /**
   * The records organization `organizationId` has in each of `tables`, in their order, counted
   * as plugin `name`'s plain login with the organization set, so row-level security counts
   * exactly what the plugin sees.
   */
  private async recordsIn(
    organizationId: string,
    name: string,
    tables: readonly PluginTable[],
  ): Promise<number[]> {
    if (tables.length === 0) return [];
    const { databaseUrl, secretsKey } = this.settings;
    const client = new pg.Client({
      connectionString: pluginLoginUrl(databaseUrl, name, 'plain', secretsKey),
    });
    await client.connect();
    const schema = client.escapeIdentifier(pluginSchemaOf(name));
    try {
      await client.query('BEGIN READ ONLY');
      await client.query('SELECT set_config($1, $2, true)', [organizationSetting, organizationId]);
      const counts: number[] = [];
      for (const table of tables) {
        const { rows } = await client.query<{ count: string }>(
          `SELECT count(*)::text AS count FROM ${schema}.${client.escapeIdentifier(table.name)}`,
        );
        counts.push(Number(rows[0]?.count ?? 0));
      }
      await client.query('COMMIT');
      return counts;
    } finally {
      await client.end();
    }
  }
}
