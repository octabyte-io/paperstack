import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addDataPlugin,
  inOrganization,
  notesTable,
  pluginDataOf,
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
import { RecordingLogger } from '../testing/recording-logger.js';
import { addPerson, signIn } from '../testing/users.js';

/** Where the api's own `pg` lives, so a test plugin can open a connection itself. */
const pgModule = import.meta.resolve('pg');

/** The organization the migration's note is written for. */
const migrationsOrganization = '00000000-0000-0000-0000-000000000000';

/**
 * An install step that counts, as the plain login at `plainUrl`, the notes the migrations' organization
 * has already.
 */
const countingNotes = (plainUrl: string) => `import pg from ${JSON.stringify(pgModule)};
export default {
  onInstall: async (ctx) => {
    const client = new pg.Client({ connectionString: ${JSON.stringify(plainUrl)} });
    await client.connect();
    try {
      await client.query(${JSON.stringify(inOrganization(migrationsOrganization))});
      const { rows } = await client.query('select count(*)::int as count from plugin_notes.notes');
      ctx.log.info('Notes holds ' + rows[0].count + ' notes');
    } finally {
      await client.end();
    }
  },
};`;

describe('installing a plugin that keeps its own data', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;

  beforeAll(async () => {
    // Notes' install step needs the address of the database its stack makes, so it is written once
    // that is known, before the api reads the folder again.
    await addDataPlugin(folder, 'notes', {});
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      timings: roomyPluginTimings(),
    });
    await addDataPlugin(
      folder,
      'notes',
      {
        '0000_notes': [notesTable],
        '0001_first_note': [
          `INSERT INTO "notes" ("organization_id", "body") VALUES ('${migrationsOrganization}', 'Written by a migration');`,
        ],
      },
      countingNotes(pluginLogin(stack.databaseUrl, 'notes', 'plain')),
    );
    stack = await stack.restart({ workerLogger: workerLog });
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('sets up nothing for a plugin in the folder that is installed nowhere', async () => {
    expect(await pluginDataOf(stack.databaseUrl, 'notes')).toEqual({ schema: null, logins: [] });
  });

  it('makes the schema and both logins, and runs the migrations before the install hook', async () => {
    const answer = await postPlugin(stack.url, stack.cookie, 'notes/install');

    expect(answer.status).toBe(200);
    expect(await pluginDataOf(stack.databaseUrl, 'notes')).toEqual({
      schema: 'plugin_notes owned by plugin_notes_owner',
      logins: ['plugin_notes', 'plugin_notes_owner'],
    });
    expect(workerLog.from('plugin:notes')).toEqual([
      { level: 'log', message: 'Notes holds 1 notes' },
    ]);
  });

  it('fills the journal inside the plugin’s schema', async () => {
    expect(
      await stack.sql('select created_at::text from plugin_notes.__drizzle_migrations order by id'),
    ).toEqual([{ created_at: '1760000000000' }, { created_at: '1760000001000' }]);
  });

  it('gives the plain login its fixed limits, and the owner login none', async () => {
    expect(
      await stack.sql(
        `select rolname, rolconnlimit, rolconfig from pg_roles
         where rolname in ('plugin_notes', 'plugin_notes_owner') order by rolname`,
      ),
    ).toEqual([
      {
        rolname: 'plugin_notes',
        rolconnlimit: 10,
        rolconfig: ['statement_timeout=30s', 'idle_in_transaction_session_timeout=30s'],
      },
      { rolname: 'plugin_notes_owner', rolconnlimit: -1, rolconfig: null },
    ]);
  });

  it('lets the plain login read and write the plugin’s tables, but not change its journal', async () => {
    const plain = pluginLogin(stack.databaseUrl, 'notes', 'plain');

    expect(
      await runAs(
        plain,
        inOrganization(migrationsOrganization),
        `insert into plugin_notes.notes (body) values ('Mine')`,
        'select body from plugin_notes.notes order by body',
      ),
    ).toEqual({ rows: [{ body: 'Mine' }, { body: 'Written by a migration' }] });
    expect(await runAs(plain, 'delete from plugin_notes.__drizzle_migrations')).toEqual({
      refused: 'permission denied for table __drizzle_migrations',
    });
    expect(await runAs(plain, 'create table plugin_notes.more (id int)')).toEqual({
      refused: 'permission denied for schema plugin_notes',
    });
  });

  it('runs nothing when a second organization installs it', async () => {
    const [other] = await stack.sql(
      `insert into organizations (name) values ('Other Co') returning id::text`,
    );
    const bo = await addPerson(stack.databaseUrl, String(other?.id), 'owner', {
      name: 'Bo Chen',
      email: 'bo@example.com',
    });
    const cookie = await signIn(stack.url, bo);

    const answer = await postPlugin(stack.url, cookie, 'notes/install');

    expect(answer.status).toBe(200);
    expect(await stack.sql('select count(*)::int from plugin_notes.__drizzle_migrations')).toEqual([
      { count: 2 },
    ]);
    expect(
      await stack.sql(
        `select count(*)::int from plugin_notes.notes where body = 'Written by a migration'`,
      ),
    ).toEqual([{ count: 1 }]);
  });
});
