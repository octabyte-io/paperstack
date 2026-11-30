import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDataPlugin, notesTable } from '../testing/data-plugins.js';
import {
  postPlugin,
  type PluginStack,
  roomyPluginTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';

// Only a plugin's own migration may show PostgreSQL's error text to the Owner or Admin: any other
// error setting up or checking its data is told in a fixed sentence, the real error logged.

/** Breaks reading plugin `name`'s migrations journal, as a damaged database would. */
const breakJournalOf = (stack: PluginStack, name: string) =>
  stack.sql(
    `alter table plugin_${name.replaceAll('-', '_')}.__drizzle_migrations rename column created_at to made_at`,
  );

describe('errors setting up or checking a plugin’s data', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;

  beforeAll(async () => {
    // Its statements run, but PaperStack's own write to the journal then fails.
    await addDataPlugin(folder, 'journal-locker', {
      '0000_notes': [notesTable, 'REVOKE INSERT ON "__drizzle_migrations" FROM CURRENT_USER;'],
    });
    await addDataPlugin(folder, 'unchecked', { '0000_notes': [notesTable] });
    await addDataPlugin(folder, 'unreadable-journal', { '0000_notes': [notesTable] });
    stack = await startPluginStack({ folder, timings: roomyPluginTimings() });
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  it('refuses an install whose set-up fails outside the plugin’s migrations without PostgreSQL’s text', async () => {
    expect(await post('journal-locker/install')).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_migration_failed',
        detail:
          'Journal-locker’s data couldn’t be set up, so it wasn’t installed; the api log says why.',
      },
    });
  });

  it('tells a step held off because its data couldn’t be checked without the error', async () => {
    expect((await post('unchecked/install')).status).toBe(200);
    await breakJournalOf(stack, 'unchecked');
    stack = await stack.restartWorker();

    expect(await post('unchecked/enable', { approvedScopes: [] })).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_step_failed',
        detail:
          'Unchecked’s turn-on step failed: The plugin is held off: Its data couldn’t be checked; the worker log says why.',
      },
    });
  });

  it('holds off a plugin whose data couldn’t be brought up to date at start without the error', async () => {
    expect((await post('unreadable-journal/install')).status).toBe(200);
    await breakJournalOf(stack, 'unreadable-journal');

    stack = await stack.restart();

    const plugin = (await (
      await fetch(`${stack.url}/api/v1/plugins/unreadable-journal`, {
        headers: { cookie: stack.cookie },
      })
    ).json()) as Record<string, unknown>;
    expect(plugin).toMatchObject({
      state: 'update_failed',
      problems: [
        'The update of its data failed, so its data is as it was; the api log says why. Fix that and restart PaperStack',
      ],
    });
  });
});
