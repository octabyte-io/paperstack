import { errorText } from '../logging/logged-error.js';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { journalTable, notInstalledBecause } from '@paperstack/plugin-data';
import pg from 'pg';
import { ProblemException } from '../api-pattern/problem.js';
import { migrationLockId } from '../database/migrate.js';
import type { PluginLoginKind, SecretsKey } from '../secrets/secrets.js';
import type { FoundPlugin } from './plugin-catalogue.js';
import {
  loginKinds,
  makePluginSchema,
  pluginLoginsOf,
  pluginLoginUrl,
  pluginOfSchema,
  pluginSchemaExists,
  pluginSchemaOf,
} from './plugin-logins.js';
import { dataNewerRefusal } from './plugin-data-upgrades.js';
import { dataStandingOf, runPluginMigrations } from './plugin-migrations.js';

/** Where plugin data lives: core's own database, and the key the logins' passwords come from. */
export interface PluginDataSettings {
  databaseUrl: string;
  secretsKey: SecretsKey;
}

export const PLUGIN_DATA_SETTINGS = Symbol('PLUGIN_DATA_SETTINGS');

/**
 * Where PaperStack runs: a self-hosted install, or PaperStack Cloud (after v1.0), whose plugin
 * tables are shared by every organization, so their size can't be split per organization and an
 * emptied schema is never dropped.
 */
export type InstallKind = 'self_hosted' | 'cloud';

/** The install kind; self-hosted until PaperStack Cloud provides its own. */
export const INSTALL_KIND = Symbol('INSTALL_KIND');

/** What uninstalling a plugin is asked to do with its plugin data (ADR 0082). */
export type DataChoice = 'keep' | 'delete';

/** What became of an uninstalled plugin's data: kept, deleted, or none to begin with. */
export type UninstalledData = 'kept' | 'deleted' | 'none';

/**
 * Plugin data (ADR 0062): each plugin that ships plugin migrations keeps its rows in a PostgreSQL
 * schema of its own, reached only through its own two logins (ADR 0068), walled off from core's
 * tables, functions and `public` by PostgreSQL itself.
 */
@Injectable()
export class PluginData {
  private readonly logger = new Logger('Plugins');

  constructor(
    @Inject(PLUGIN_DATA_SETTINGS) private readonly settings: PluginDataSettings,
    @Inject(INSTALL_KIND) private readonly installKind: InstallKind,
  ) {}

  /**
   * Runs `install` (the plugin's install hook and the saving of its install in organization
   * `organizationId`) once `plugin`'s data is set up (ADR 0066), telling it whether data kept there
   * from an earlier install is picked up (ADR 0082). A plugin that ships no migrations has nothing
   * to set up. Otherwise this takes the core migrations' lock for as long as `install` runs; when
   * the plugin has no schema yet (it is installed nowhere), it makes the schema and both logins,
   * then runs its migrations as the owner login. When it has one (data kept from an install
   * elsewhere, or before), data newer than its folder is refused (`409 plugin_data_newer`) and data
   * behind it gets the pending migrations, nothing else of it touched. A failing migration is
   * refused (`422 plugin_migration_failed`); on a new schema, then or when `install` fails, the
   * schema and the logins made here are removed again.
   */
  async settingUp<Result>(
    plugin: FoundPlugin,
    organizationId: string,
    install: (keptData: boolean) => Promise<Result>,
  ): Promise<Result> {
    if (plugin.migrations.length === 0) return install(false);
    const { name } = plugin.manifest;
    const schema = pluginSchemaOf(name);
    const client = new pg.Client({ connectionString: this.settings.databaseUrl });
    await client.connect();
    try {
      await client.query('SELECT pg_advisory_lock($1)', [migrationLockId]);
      if (await pluginSchemaExists(client, schema)) {
        // Data kept from an install elsewhere, or before: never under an older folder (ADR 0066).
        const standing = await dataStandingOf(
          (text) => client.query(text),
          schema,
          plugin.migrations,
        );
        if (standing === 'newer') throw dataNewerRefusal(plugin.manifest.displayName);
        const keptData = await this.hasRows(organizationId, name);
        if (standing === 'behind') await this.migrate(plugin);
        return await install(keptData);
      }
      const made = await makePluginSchema(client, name, this.settings.secretsKey);
      try {
        await this.migrate(plugin);
        return await install(false);
      } catch (error) {
        await this.remove(client, name, made);
        throw error;
      }
    } finally {
      // Closing the connection lets go of the lock too.
      await client.end();
    }
  }

  /**
   * Runs `uninstall` (the transaction that deletes plugin `name`'s installed row in organization
   * `organizationId` and records its `plugin.uninstalled` entry), doing with its plugin data what
   * `choice` asks (ADR 0082) and handing it what became of the data, with `deleteRows` to call
   * last inside its transaction. A plugin with no tables keeps no data (`none`). Keeping leaves
   * the tables untouched and unread; when the organization has no rows in them, there is nothing
   * to keep (`none`), and the schema is dropped once emptied as on delete. Deleting removes the
   * organization's rows as {@link deleting} says, so a failing delete changes nothing.
   */
  async uninstalling(
    organizationId: string,
    name: string,
    choice: DataChoice,
    uninstall: (data: UninstalledData, deleteRows: () => Promise<void>) => Promise<void>,
  ): Promise<void> {
    const nothing = () => Promise.resolve();
    const tables = await this.withCore((client) => tablesIn(client, name));
    if (tables.length === 0) return uninstall('none', nothing);
    if (choice === 'delete') {
      return this.deleting(organizationId, name, (deleteRows) => uninstall('deleted', deleteRows));
    }
    // With no rows of the organization's, nothing is kept, and an emptied schema goes as on delete.
    if (await this.hasRows(organizationId, name)) return uninstall('kept', nothing);
    await this.droppingWhenEmpty(name, () => uninstall('none', nothing));
  }

  /**
   * Runs `work` (a transaction saving the delete's audit entry), handing it `deleteRows` to call
   * last inside it, which deletes organization `organizationId`'s rows from every table of plugin
   * `name`'s schema, in one transaction as its owner login, each delete naming the organization
   * itself; no plugin code runs (ADR 0082). After it, an emptied schema is dropped with its logins
   * and journal on a self-hosted install, but never while some organization still has the plugin
   * installed or rows in it. Used by uninstalling with `delete`, and by deleting kept data later.
   */
  async deleting(
    organizationId: string,
    name: string,
    work: (deleteRows: () => Promise<void>) => Promise<void>,
  ): Promise<void> {
    await this.droppingWhenEmpty(name, () => work(() => this.deleteRows(organizationId, name)));
  }

  /**
   * Runs `work`, then drops plugin `name`'s schema with its logins and journal on a self-hosted
   * install when no organization has the plugin installed or rows in it.
   */
  private async droppingWhenEmpty(name: string, work: () => Promise<void>): Promise<void> {
    await this.withCore(async (client) => {
      // The core migrations' lock, which an install takes too, so no install elsewhere starts on a
      // schema about to be dropped.
      await client.query('SELECT pg_advisory_lock($1)', [migrationLockId]);
      await work();
      if (this.installKind === 'self_hosted') await this.dropWhenEmpty(client, name);
    });
  }

  /**
   * The names of the plugins that have a schema of plugin data, in name order: installed somewhere,
   * or uninstalled with their data kept, folder or no folder.
   */
  async withSchemas(): Promise<string[]> {
    const { rows } = await this.withCore((client) =>
      client.query<{ schema: string }>(
        `SELECT n.nspname AS schema FROM pg_namespace n JOIN pg_roles r ON r.oid = n.nspowner
         WHERE n.nspname LIKE 'plugin\\_%' AND r.rolname = n.nspname || '_owner'
         ORDER BY n.nspname`,
      ),
    );
    return rows.flatMap(({ schema }) => pluginOfSchema(schema) ?? []);
  }

  /** Runs `work` on one transaction of plugin `name`'s owner login, rolled back if it fails. */
  private async asOwner<Result>(
    name: string,
    work: (client: pg.Client) => Promise<Result>,
  ): Promise<Result> {
    const { databaseUrl, secretsKey } = this.settings;
    const client = new pg.Client({
      connectionString: pluginLoginUrl(databaseUrl, name, 'owner', secretsKey),
    });
    await client.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      await client.end();
    }
  }

  /** Whether organization `organizationId` has a row in any table of plugin `name`'s schema. */
  private hasRows(organizationId: string, name: string): Promise<boolean> {
    return this.asOwner(name, async (client) => {
      for (const table of await tablesIn(client, name)) {
        const { rowCount } = await client.query(
          `SELECT 1 FROM ${table} WHERE organization_id = $1 LIMIT 1`,
          [organizationId],
        );
        if (rowCount !== 0) return true;
      }
      return false;
    });
  }

  /** Deletes organization `organizationId`'s rows from every table of plugin `name`'s schema. */
  private deleteRows(organizationId: string, name: string): Promise<void> {
    return this.asOwner(name, async (client) => {
      for (const table of await tablesIn(client, name)) {
        await client.query(`DELETE FROM ${table} WHERE organization_id = $1`, [organizationId]);
      }
    });
  }

  /**
   * Drops plugin `name`'s schema with its logins and journal when no organization has it installed
   * and none of its tables holds a row. A drop that fails is only logged: the schema stays as it
   * was, and usable.
   */
  private async dropWhenEmpty(client: pg.Client, name: string): Promise<void> {
    try {
      const installed = await client.query('SELECT 1 FROM installed_plugins WHERE name = $1', [
        name,
      ]);
      if (installed.rowCount !== 0) return;
      for (const table of await tablesIn(client, name)) {
        const { rowCount } = await client.query(`SELECT 1 FROM ${table} LIMIT 1`);
        if (rowCount !== 0) return;
      }
      await this.drop(client, name, loginKinds);
      this.logger.log(`Dropped the emptied data of plugin ${name} with its logins`);
    } catch (error) {
      this.logger.error(
        `The emptied data of plugin ${name} couldn’t be dropped: ${errorText(error)}`,
      );
    }
  }

  /** Runs `work` on a short connection of core's own login, closed after (letting go of its locks). */
  private async withCore<Result>(work: (client: pg.Client) => Promise<Result>): Promise<Result> {
    const client = new pg.Client({ connectionString: this.settings.databaseUrl });
    await client.connect();
    try {
      return await work(client);
    } finally {
      await client.end();
    }
  }

  /**
   * Runs `plugin`'s migrations as its owner login; a failing one, or a schema whose tables let
   * organizations' rows mix, refuses the install, naming the problem. Any other error refuses it
   * too, told in a fixed sentence and logged.
   */
  private async migrate(plugin: FoundPlugin): Promise<void> {
    const { name, displayName } = plugin.manifest;
    const { databaseUrl, secretsKey } = this.settings;
    try {
      const ran = await runPluginMigrations(
        pluginLoginUrl(databaseUrl, name, 'owner', secretsKey),
        { schema: pluginSchemaOf(name), plainLogin: pluginLoginsOf(name).plain },
        plugin.migrations,
      );
      this.logger.log(`Set up the data of plugin ${name}: ${String(ran)} migrations run`);
    } catch (error) {
      // A plugin's own migration may show PostgreSQL's error, as it is about the plugin's own SQL;
      // any other error is only logged.
      const because = notInstalledBecause(displayName, error);
      if (because !== undefined) {
        this.logger.warn(`Plugin ${name} wasn’t installed: its ${(error as Error).message}`);
        throw new ProblemException(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'plugin_migration_failed',
          because,
        );
      }
      this.logger.error(
        `Plugin ${name} wasn’t installed: its data couldn’t be set up: ${errorText(error)}`,
      );
      throw new ProblemException(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'plugin_migration_failed',
        `${displayName}’s data couldn’t be set up, so it wasn’t installed; the api log says why.`,
      );
    }
  }

  /** Removes plugin `name`'s schema, and the logins of `made`, after a refused install. */
  private async remove(client: pg.Client, name: string, made: PluginLoginKind[]): Promise<void> {
    try {
      await this.drop(client, name, made);
    } catch (error) {
      this.logger.error(
        `The data of plugin ${name}, whose install was refused, couldn’t be removed: ${errorText(error)}`,
      );
    }
  }

  /** Drops plugin `name`'s schema (its journal with it) and its logins of `kinds`, all at once. */
  private async drop(
    client: pg.Client,
    name: string,
    kinds: readonly PluginLoginKind[],
  ): Promise<void> {
    const logins = pluginLoginsOf(name);
    try {
      await client.query('BEGIN');
      await client.query(
        `DROP SCHEMA IF EXISTS ${client.escapeIdentifier(pluginSchemaOf(name))} CASCADE`,
      );
      for (const kind of kinds) {
        const login = client.escapeIdentifier(logins[kind]);
        await client.query(`DROP OWNED BY ${login}`);
        await client.query(`DROP ROLE ${login}`);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }
}

/** One table of a plugin's schema, as the catalogue knows it. */
export interface PluginTable {
  name: string;
  /** Its bytes on disk, indexes and partitions included. */
  bytes: number;
}

/**
 * The tables of plugin `name`'s schema, but its migrations journal, from the catalogue, by name:
 * plain and partitioned ones (a partition counts as part of its table), each with its size.
 */
export async function pluginTablesOf(client: pg.Client, name: string): Promise<PluginTable[]> {
  const { rows } = await client.query<{ name: string; bytes: string }>(
    `SELECT c.relname AS name,
       (CASE c.relkind WHEN 'p' THEN
         (SELECT coalesce(sum(pg_total_relation_size(t.relid)), 0) FROM pg_partition_tree(c.oid) t)
         ELSE pg_total_relation_size(c.oid) END)::text AS bytes
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relname <> $2 AND c.relkind IN ('r', 'p') AND NOT c.relispartition
     ORDER BY c.relname`,
    [pluginSchemaOf(name), journalTable],
  );
  return rows.map((row) => ({ name: row.name, bytes: Number(row.bytes) }));
}

/** The tables of plugin `name`'s schema, as {@link pluginTablesOf} finds them, as quoted `schema.table` names. */
async function tablesIn(client: pg.Client, name: string): Promise<string[]> {
  const schema = client.escapeIdentifier(pluginSchemaOf(name));
  return (await pluginTablesOf(client, name)).map(
    (table) => `${schema}.${client.escapeIdentifier(table.name)}`,
  );
}
