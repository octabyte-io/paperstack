import { join } from 'node:path';
import { pluginMigrationsOf } from '@paperstack/plugin-data';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addDataPlugin,
  inOrganization,
  notesTable,
  pluginLogin,
  runAs,
} from '../testing/data-plugins.js';
import { addOtherOrganization } from '../testing/documents.js';
import {
  startPluginStack,
  type PluginStack,
  postPlugin,
  roomyPluginTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { runPluginMigrations } from './plugin-migrations.js';

// Ledger keeps notes for Acme Docs (organization A) and Other Co (organization B), whose rows are
// added straight into its table. Its plain login, the one `ctx.db` uses, must keep to the
// organization set for its work.
describe('the organization on every plugin row', () => {
  const folder = TestPluginsFolder.make();
  const migrations = {
    '0000_notes': [notesTable],
    '0001_long_notes': [
      `CREATE VIEW "long_notes" AS SELECT * FROM "notes" WHERE length("body") > 1;`,
    ],
  };
  let stack: PluginStack;
  let organizationA: string;
  let organizationB: string;

  beforeAll(async () => {
    await addDataPlugin(folder, 'ledger', migrations);
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
    expect((await postPlugin(stack.url, stack.cookie, 'ledger/install')).status).toBe(200);
    organizationA = stack.owner.organizationId;
    ({ organizationId: organizationB } = await addOtherOrganization(stack.databaseUrl));
  });

  afterAll(async () => {
    await stack.stop();
  });

  async function startWithNotes() {
    await stack.sql('delete from plugin_ledger.notes');
    await stack.sql(
      `insert into plugin_ledger.notes (organization_id, body) values ($1, 'A1'), ($1, 'A2'), ($2, 'B1')`,
      [organizationA, organizationB],
    );
  }

  const plain = (...statements: string[]) =>
    runAs(pluginLogin(stack.databaseUrl, 'ledger', 'plain'), ...statements);
  const asA = (...statements: string[]) => plain(inOrganization(organizationA), ...statements);
  const notesOf = async () =>
    stack.sql(
      `select organization_id::text = $1 as of_a, body from plugin_ledger.notes order by body`,
      [organizationA],
    );

  it('shows organization A only its own rows', async () => {
    await startWithNotes();

    expect(await asA('select body from plugin_ledger.notes order by body')).toEqual({
      rows: [{ body: 'A1' }, { body: 'A2' }],
    });
  });

  it('shows organization A only its own rows through a view of the plugin’s', async () => {
    await startWithNotes();

    expect(await asA('select body from plugin_ledger.long_notes order by body')).toEqual({
      rows: [{ body: 'A1' }, { body: 'A2' }],
    });
  });

  it('never lets organization A change or delete organization B’s rows', async () => {
    await startWithNotes();

    expect(
      await asA(
        `update plugin_ledger.notes set body = body || ' changed'`,
        `delete from plugin_ledger.notes where body = 'B1'`,
        'select count(*)::int from plugin_ledger.notes',
      ),
    ).toEqual({ rows: [{ count: 2 }] });
    expect(await notesOf()).toEqual([
      { of_a: true, body: 'A1 changed' },
      { of_a: true, body: 'A2 changed' },
      { of_a: false, body: 'B1' },
    ]);
  });

  it('fills in organization A on an insert that doesn’t name it', async () => {
    await startWithNotes();

    expect(
      await asA(`insert into plugin_ledger.notes (body) values ('A3') returning body`),
    ).toEqual({ rows: [{ body: 'A3' }] });
    expect(await notesOf()).toContainEqual({ of_a: true, body: 'A3' });
  });

  it('refuses an insert or a move into organization B', async () => {
    await startWithNotes();

    expect(
      await asA(
        `insert into plugin_ledger.notes (organization_id, body) values ('${organizationB}', 'Sneaky')`,
      ),
    ).toEqual({
      refused: 'new row violates row-level security policy for table "notes"',
    });
    expect(
      await asA(`update plugin_ledger.notes set organization_id = '${organizationB}'`),
    ).toEqual({
      refused: 'new row violates row-level security policy for table "notes"',
    });
  });

  it('shows nothing and takes no insert when no organization is set', async () => {
    await startWithNotes();

    expect(await plain('select count(*)::int from plugin_ledger.notes')).toEqual({
      rows: [{ count: 0 }],
    });
    expect(
      await plain(
        inOrganization(''),
        `insert into plugin_ledger.notes (organization_id, body) values ('${organizationA}', 'A3')`,
      ),
    ).toEqual({ refused: 'new row violates row-level security policy for table "notes"' });
    expect(await plain(`insert into plugin_ledger.notes (body) values ('Nobody’s')`)).toEqual({
      refused: 'new row violates row-level security policy for table "notes"',
    });
  });

  it('never lets the plain login switch row-level security off', async () => {
    await startWithNotes();

    expect(await asA('alter table plugin_ledger.notes disable row level security')).toEqual({
      refused: 'must be owner of table notes',
    });
    expect(
      await asA('set row_security = off', 'select count(*)::int from plugin_ledger.notes'),
    ).toEqual({
      refused: 'query would be affected by row-level security policy for table "notes"',
    });
  });

  it('lets a migration’s data fix reach every organization’s rows', async () => {
    await startWithNotes();
    await addDataPlugin(folder, 'ledger', {
      ...migrations,
      '0002_shout': [`UPDATE "notes" SET "body" = "body" || '!';`],
    });
    const read = await pluginMigrationsOf(join(folder.path, 'ledger'));
    if (!('migrations' in read)) throw new Error(read.problem);

    expect(
      await runPluginMigrations(
        pluginLogin(stack.databaseUrl, 'ledger', 'owner'),
        { schema: 'plugin_ledger', plainLogin: 'plugin_ledger' },
        read.migrations,
      ),
    ).toBe(1);
    expect(await notesOf()).toEqual([
      { of_a: true, body: 'A1!' },
      { of_a: true, body: 'A2!' },
      { of_a: false, body: 'B1!' },
    ]);
    expect(await asA('select body from plugin_ledger.notes order by body')).toEqual({
      rows: [{ body: 'A1!' }, { body: 'A2!' }],
    });
  });
});
