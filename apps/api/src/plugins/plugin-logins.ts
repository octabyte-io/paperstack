import type pg from 'pg';
import { type PluginLoginKind, pluginLoginPassword, type SecretsKey } from '../secrets/secrets.js';

/** PostgreSQL cuts names longer than this many bytes, so no plugin name may need more. */
const nameBytesLimit = 63;

/**
 * The PostgreSQL schema plugin `name`'s data lives in (ADR 0062): `plugin_` and its fixed name, dashes
 * made underscores (`auto-tag` → `plugin_auto_tag`). Manifest names (2 to 40 lowercase letters,
 * digits and single dashes, starting with a letter) always fit; anything longer than 63 bytes or
 * starting with `pg_` is refused all the same, as PostgreSQL would cut or refuse it.
 */
export function pluginSchemaOf(name: string): string {
  const schema = `plugin_${name.replaceAll('-', '_')}`;
  if (
    !/^plugin_[a-z][a-z0-9_]*$/.test(schema) ||
    Buffer.byteLength(loginOf(schema, 'owner')) > nameBytesLimit
  ) {
    throw new Error(`The plugin name ${name} can’t name a PostgreSQL schema and its logins`);
  }
  return schema;
}

/** The plugin whose data schema is `schema`, or `undefined` when no plugin name makes it. */
export function pluginOfSchema(schema: string): string | undefined {
  const name = schema.slice('plugin_'.length).replaceAll('_', '-');
  try {
    return pluginSchemaOf(name) === schema ? name : undefined;
  } catch {
    return undefined;
  }
}

/** Whether plugin schema `schema` is in the database `client` is on. */
export async function pluginSchemaExists(client: pg.Client, schema: string): Promise<boolean> {
  const { rowCount } = await client.query('SELECT 1 FROM pg_namespace WHERE nspname = $1', [
    schema,
  ]);
  return rowCount !== 0;
}

/** The login of `kind` for the plugin whose schema is `schema`: the owner's ends in `_owner`. */
function loginOf(schema: string, kind: PluginLoginKind): string {
  return kind === 'owner' ? `${schema}_owner` : schema;
}

/**
 * The names of plugin `name`'s two database logins (ADR 0068): the owner of its schema (such as
 * `plugin_auto_tag_owner`) and the plain one (`plugin_auto_tag`).
 */
export function pluginLoginsOf(name: string): Record<PluginLoginKind, string> {
  const schema = pluginSchemaOf(name);
  return { owner: loginOf(schema, 'owner'), plain: loginOf(schema, 'plain') };
}

/**
 * The address of the database at `databaseUrl` (core's own), signed in as plugin `name`'s `kind`
 * login with its password worked out from `key` (ADR 0083).
 */
export function pluginLoginUrl(
  databaseUrl: string,
  name: string,
  kind: PluginLoginKind,
  key: SecretsKey,
): string {
  const url = new URL(databaseUrl);
  url.username = encodeURIComponent(pluginLoginsOf(name)[kind]);
  url.password = encodeURIComponent(pluginLoginPassword(key, name, kind));
  return url.toString();
}

/** Both kinds of a plugin's logins. */
export const loginKinds: readonly PluginLoginKind[] = ['owner', 'plain'];

/** The plain login's fixed limits (ADR 0084); the owner login carries none. */
const plainLimits = {
  connectionLimit: 10,
  settings: { statement_timeout: '30s', idle_in_transaction_session_timeout: '30s' },
};

/**
 * Inside the caller's transaction on `client` (core's own login), makes plugin `name`'s two logins
 * or takes over those already there: sets both passwords from `key`, the plain login's limits and
 * no others, shuts PostgreSQL's default open doors to them, and checks the wall holds. Runs any
 * number of times. Answers the logins it made anew.
 */
export async function setUpPluginLogins(
  client: pg.Client,
  name: string,
  key: SecretsKey,
): Promise<PluginLoginKind[]> {
  const logins = pluginLoginsOf(name);
  const id = (kind: PluginLoginKind) => client.escapeIdentifier(logins[kind]);
  const made: PluginLoginKind[] = [];
  // Lets core's login (when it isn't a superuser) act as the logins it makes, so it can give the
  // owner its schema and its tables, and remove both logins again.
  await client.query("SET LOCAL createrole_self_grant = 'set, inherit'");
  for (const kind of loginKinds) {
    const password = client.escapeLiteral(pluginLoginPassword(key, name, kind));
    const limit = kind === 'plain' ? plainLimits.connectionLimit : -1;
    const { rowCount } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [
      logins[kind],
    ]);
    const attributes = `NOINHERIT LOGIN PASSWORD ${password} CONNECTION LIMIT ${String(limit)}`;
    if (rowCount === 0) {
      await client.query(`CREATE ROLE ${id(kind)} WITH ${attributes}`);
      made.push(kind);
    } else {
      await client.query(`ALTER ROLE ${id(kind)} WITH ${attributes}`);
    }
    await client.query(`ALTER ROLE ${id(kind)} RESET ALL`);
  }
  for (const [setting, value] of Object.entries(plainLimits.settings)) {
    await client.query(`ALTER ROLE ${id('plain')} SET ${setting} = ${client.escapeLiteral(value)}`);
  }
  await shutDefaultDoors(client, `${id('owner')}, ${id('plain')}`);
  await checkWall(client, name);
  return made;
}

/**
 * Shuts the doors PostgreSQL leaves open to every login (ADR 0068): rights in `public` (where
 * core's tables and functions are) and on this database are taken from everyone but core's own
 * login, and `logins` may only connect.
 */
async function shutDefaultDoors(client: pg.Client, logins: string): Promise<void> {
  const { rows } = await client.query<{ name: string }>('SELECT current_database() AS name');
  const database = client.escapeIdentifier(rows[0]?.name ?? '');
  await client.query('GRANT USAGE ON SCHEMA public TO CURRENT_USER');
  await client.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
  await client.query(`GRANT CONNECT, TEMPORARY ON DATABASE ${database} TO CURRENT_USER`);
  await client.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`);
  await client.query(`GRANT CONNECT ON DATABASE ${database} TO ${logins}`);
}

/**
 * Throws unless both of plugin `name`'s logins are walled in: no rights in `public`, no temporary
 * tables, no strong attributes and a member of no other role (so `SET ROLE` and `RESET ROLE`
 * gain nothing). Core's login lacking the rights to shut a door shows here.
 */
async function checkWall(client: pg.Client, name: string): Promise<void> {
  const { rows } = await client.query<{ login: string }>(
    `SELECT r.rolname AS login FROM pg_roles r
     WHERE r.rolname = ANY($1)
       AND (has_schema_privilege(r.oid, 'public', 'USAGE')
         OR has_schema_privilege(r.oid, 'public', 'CREATE')
         OR has_database_privilege(r.oid, current_database(), 'TEMPORARY')
         OR r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls
         OR EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid))`,
    [Object.values(pluginLoginsOf(name))],
  );
  if (rows.length > 0) {
    throw new Error(
      `The database logins ${rows.map(({ login }) => login).join(', ')} of plugin ${name} can’t be walled off: PaperStack’s own database login must own its database and may create logins (CREATEROLE)`,
    );
  }
}

/**
 * On `client` (core's own login), makes plugin `name`'s schema and both logins (or takes over logins
 * left without a schema), shuts PostgreSQL's default open doors to them, and checks the wall holds,
 * all in one transaction. Answers the logins it made anew.
 */
export async function makePluginSchema(
  client: pg.Client,
  name: string,
  key: SecretsKey,
): Promise<PluginLoginKind[]> {
  await client.query('BEGIN');
  try {
    const made = await setUpPluginLogins(client, name, key);
    const owner = client.escapeIdentifier(pluginLoginsOf(name).owner);
    await client.query(
      `CREATE SCHEMA ${client.escapeIdentifier(pluginSchemaOf(name))} AUTHORIZATION ${owner}`,
    );
    await client.query('COMMIT');
    return made;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}
