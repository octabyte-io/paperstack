import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecretsKey } from '../secrets/secrets.js';
import {
  addDataPlugin,
  inOrganization,
  notesTable,
  pluginLogin,
  runAs,
} from '../testing/data-plugins.js';
import {
  startPluginStack,
  type PluginStack,
  postPlugin,
  roomyPluginTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { queryTestDatabase } from '../testing/postgres.js';
import { pluginLoginsOf, pluginLoginUrl } from './plugin-logins.js';

/** The organization the test notes are written for. */
const notesOrganization = '00000000-0000-0000-0000-000000000001';

/** A secrets key other than the test one, as after a `SECRETS_KEY` rotation. */
const newKey = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

const logins = pluginLoginsOf('mended');

/**
 * Everything about Mended's logins and schema a repair may put back (all but the passwords, whose
 * stored form changes with every setting): the logins' attributes and settings, who owns what,
 * every right, and the row-level security policies.
 */
async function walls(databaseUrl: string): Promise<Record<string, unknown>[][]> {
  return Promise.all([
    queryTestDatabase(
      databaseUrl,
      `select rolname, rolinherit, rolcanlogin, rolconnlimit, rolconfig, rolsuper, rolcreaterole
       from pg_roles where rolname = any($1) order by rolname`,
      [[logins.owner, logins.plain]],
    ),
    queryTestDatabase(
      databaseUrl,
      `select n.nspname, pg_get_userbyid(n.nspowner) as owner, n.nspacl::text as rights
       from pg_namespace n where n.nspname in ('public', 'plugin_mended') order by n.nspname`,
    ),
    queryTestDatabase(
      databaseUrl,
      `select c.relname, pg_get_userbyid(c.relowner) as owner, c.relacl::text as rights,
         c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'plugin_mended' order by c.relname`,
    ),
    queryTestDatabase(
      databaseUrl,
      `select tablename, policyname, roles::text, qual, with_check from pg_policies
       where schemaname = 'plugin_mended' order by tablename, policyname`,
    ),
    queryTestDatabase(
      databaseUrl,
      'select datacl::text as rights from pg_database where datname = current_database()',
    ),
  ]);
}

const auditEntryCount = async (databaseUrl: string) =>
  (await queryTestDatabase(databaseUrl, 'select count(*)::int as count from audit_entries'))[0];

describe('repairing each plugin’s database logins at every api start', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let installed: Record<string, unknown>[][];

  beforeAll(async () => {
    await addDataPlugin(folder, 'mended', { '0000_notes': [notesTable] });
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    expect((await postPlugin(stack.url, stack.cookie, 'mended/install')).status).toBe(200);
    installed = await walls(stack.databaseUrl);
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('remakes a dropped plain login, resets the owner’s password and puts back limits, rights and row-level security', async () => {
    const plain = `"${logins.plain}"`;
    for (const statement of [
      `ALTER ROLE "${logins.owner}" PASSWORD 'not-from-the-key'`,
      `DROP OWNED BY ${plain}`,
      `DROP ROLE ${plain}`,
      'ALTER TABLE plugin_mended.notes DISABLE ROW LEVEL SECURITY',
      'ALTER TABLE plugin_mended.notes OWNER TO CURRENT_USER',
      'GRANT ALL ON SCHEMA public TO PUBLIC',
    ]) {
      await queryTestDatabase(stack.databaseUrl, statement);
    }
    expect(await runAs(pluginLogin(stack.databaseUrl, 'mended', 'owner'), 'select 1')).toEqual({
      refused: `password authentication failed for user "${logins.owner}"`,
    });

    stack = await stack.restart();

    expect(await walls(stack.databaseUrl)).toEqual(installed);
    expect(
      await runAs(
        pluginLogin(stack.databaseUrl, 'mended', 'plain'),
        inOrganization(notesOrganization),
        "insert into plugin_mended.notes (body) values ('Kept apart again')",
        'select body from plugin_mended.notes',
      ),
    ).toEqual({ rows: [{ body: 'Kept apart again' }] });
    expect(
      await runAs(
        pluginLogin(stack.databaseUrl, 'mended', 'owner'),
        'select count(*)::int as count from plugin_mended.notes',
      ),
    ).toEqual({ rows: [{ count: 1 }] });
    expect(
      await runAs(pluginLogin(stack.databaseUrl, 'mended', 'plain'), 'select * from documents'),
    ).toEqual({ refused: 'relation "documents" does not exist' });
  });

  it('sets the plain login’s limits as at install', async () => {
    const [plain] = await queryTestDatabase(
      stack.databaseUrl,
      'select rolconnlimit, rolconfig from pg_roles where rolname = $1',
      [logins.plain],
    );

    expect(plain).toEqual({
      rolconnlimit: 10,
      rolconfig: ['statement_timeout=30s', 'idle_in_transaction_session_timeout=30s'],
    });
  });

  it('changes nothing and writes no audit entry when run again', async () => {
    const entries = await auditEntryCount(stack.databaseUrl);

    stack = await stack.restart();

    expect(await walls(stack.databaseUrl)).toEqual(installed);
    expect(await auditEntryCount(stack.databaseUrl)).toEqual(entries);
  });

  it('sets both passwords from a new SECRETS_KEY after a restart with it', async () => {
    stack = await stack.restart({ env: { SECRETS_KEY: newKey } });

    for (const kind of ['plain', 'owner'] as const) {
      const url = pluginLoginUrl(stack.databaseUrl, 'mended', kind, new SecretsKey(newKey));
      expect(await runAs(url, 'select 1 as one')).toEqual({ rows: [{ one: 1 }] });
      expect(await runAs(pluginLogin(stack.databaseUrl, 'mended', kind), 'select 1')).toEqual({
        refused: `password authentication failed for user "${logins[kind]}"`,
      });
    }
    expect(await walls(stack.databaseUrl)).toEqual(installed);
  });
});
