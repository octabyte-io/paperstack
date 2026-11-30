// Every api start repairs each plugin's database logins (ADR 0083), so a restore from a plain
// database dump (which holds the plugin schemas but not the logins) or a `SECRETS_KEY` rotation just
// works after a restart.
import { errorText } from '../logging/logged-error.js';
import { Logger } from '@nestjs/common';
import type pg from 'pg';
import type { SecretsKey } from '../secrets/secrets.js';
import {
  pluginLoginsOf,
  pluginLoginUrl,
  pluginOfSchema,
  setUpPluginLogins,
} from './plugin-logins.js';
import { runPluginMigrations } from './plugin-migrations.js';

const logger = new Logger('Plugins');

const schemaPrefix = 'plugin_';

/**
 * Walks every plugin schema in the database `client` (core's own login, holding the migrations'
 * lock) is on, at `databaseUrl`, plugin by plugin in name order: makes any missing login, sets
 * both passwords from `key`, and puts back the plain login's limits, the shut default doors, the
 * owner login's hold on its schema and tables, the plain login's rights and row-level security on
 * every plugin table. Runs any number of times and writes no audit entry. A plugin whose logins
 * can't be repaired is logged, and the rest still are.
 */
export async function repairPluginLogins(
  client: pg.Client,
  databaseUrl: string,
  key: SecretsKey,
): Promise<void> {
  const { rows } = await client.query<{ schema: string }>(
    `SELECT nspname AS schema FROM pg_namespace WHERE starts_with(nspname, $1) ORDER BY nspname`,
    [schemaPrefix],
  );
  for (const { schema } of rows) {
    const name = pluginOfSchema(schema);
    if (name === undefined) continue;
    try {
      await repairOne(client, { databaseUrl, key, name, schema });
    } catch (error) {
      logger.error(
        `The database logins of plugin ${name} couldn’t be repaired: ${errorText(error)}`,
      );
    }
  }
}

async function repairOne(
  client: pg.Client,
  target: { databaseUrl: string; key: SecretsKey; name: string; schema: string },
): Promise<void> {
  const { databaseUrl, key, name, schema } = target;
  const logins = pluginLoginsOf(name);
  await client.query('BEGIN');
  try {
    await setUpPluginLogins(client, name, key);
    await giveToOwner(client, schema, logins.owner);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
  // With no migrations to run, this only puts back the plain login's rights and row-level security.
  await runPluginMigrations(
    pluginLoginUrl(databaseUrl, name, 'owner', key),
    { schema, plainLogin: logins.plain },
    [],
  );
}

/**
 * Gives `schema` and the tables and views in it back to the `owner` login, as a restore whose
 * logins were missing leaves them with whoever restored them.
 */
async function giveToOwner(client: pg.Client, schema: string, owner: string): Promise<void> {
  const inSchema = client.escapeIdentifier(schema);
  const ownerLogin = client.escapeIdentifier(owner);
  await client.query(`ALTER SCHEMA ${inSchema} OWNER TO ${ownerLogin}`);
  const { rows } = await client.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
       AND c.relowner <> (SELECT oid FROM pg_roles WHERE rolname = $2)
     ORDER BY c.relname`,
    [schema, owner],
  );
  for (const { name } of rows) {
    await client.query(
      `ALTER TABLE ${inSchema}.${client.escapeIdentifier(name)} OWNER TO ${ownerLogin}`,
    );
  }
}
