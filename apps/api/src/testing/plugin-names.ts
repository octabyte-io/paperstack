import { expect, inject } from 'vitest';
import { pluginNamesTable, queryTestDatabase } from './postgres.js';

/**
 * Claims plugin `name` for this test file, for the whole run, before the file sets up the plugin's
 * data. Test files run at once, each on its own database, but on one Postgres server, and a plugin's
 * two database logins (`plugin_<name>`, `plugin_<name>_owner`) belong to the server, not to a
 * database: two files setting up the same plugin's data would change the same logins at the same
 * time ("tuple concurrently updated"), or find one left over by the other. So a name is held by
 * the first file that claims it, and any other file claiming it fails at once, naming both files.
 */
export async function claimPluginName(name: string): Promise<void> {
  const file = expect.getState().testPath ?? 'an unknown test file';
  const [holder] = await queryTestDatabase(
    inject('testPostgresUrl'),
    `insert into ${pluginNamesTable} (name, file) values ($1, $2)
     on conflict (name) do update set name = excluded.name returning file`,
    [name, file],
  );
  if (holder?.file !== file) {
    throw new Error(
      `The test plugin name ${name} is already used by ${String(holder?.file)}: a plugin’s database logins are shared by every test file, so give the plugin in ${file} a name of its own`,
    );
  }
}
