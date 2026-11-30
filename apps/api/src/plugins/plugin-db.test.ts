import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { addDataPlugin, notesTable } from '../testing/data-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack, roomyPluginTimings } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';

// `ctx.db` in a running plugin's own process: the plugin's plain login, handed over by the worker
// (never through the process's environment), and walled off from core's tables by PostgreSQL.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 15_000, interval: 50 });

const hearsUploads = { events: ['document.created'], scopes: ['documents:read'] };

/** Diary keeps a note of each upload it hears, saying what its process's environment holds. */
const diaryCode = `import { sql } from 'drizzle-orm';
export default {
  events: {
    'document.created': async (event, ctx) => {
      ctx.log.info('Environment: ' + JSON.stringify(process.env));
      await ctx.db.execute(sql\`insert into notes (body) values (\${event.subject.id})\`);
    },
  },
};
`;

/** The test-only "Nosy" plugin: its handler reads core's documents table, which it may not. */
const nosyCode = `import { sql } from 'drizzle-orm';
export default {
  events: {
    'document.created': async (event, ctx) => {
      await ctx.db.execute(sql\`select count(*) from public.documents\`);
    },
  },
};
`;

async function addPlugins(folder: TestPluginsFolder): Promise<void> {
  await addDataPlugin(folder, 'diary', { '0000_notes': [notesTable] }, diaryCode, hearsUploads);
  await addDataPlugin(folder, 'nosy', { '0000_notes': [notesTable] }, nosyCode, hearsUploads);
}

const deliveryTimings = shortDeliveryTimings({ firstRetryMs: 50 });

describe('ctx.db in a running plugin', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addPlugins(folder);
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      deliveryTimings,
      timings: roomyPluginTimings(),
    });
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('reaches the plugin’s own rows with a login its process’s environment never holds', async () => {
    await steps.turnOn('diary');

    const documentId = await steps.upload('Diary.txt');

    await waitUntil(async () => {
      expect(
        await stack.sql(
          'select organization_id::text as organization, body from plugin_diary.notes',
        ),
      ).toEqual([{ organization: stack.owner.organizationId, body: documentId }]);
    });
    expect(workerLog.from('plugin:diary')).toContainEqual({
      level: 'log',
      message: 'Environment: {}',
    });
    await steps.turnOff('diary');
  });

  it('fails a handler reading a core table with PostgreSQL’s own refusal, warning of it and changing nothing', async () => {
    const [before] = await stack.sql('select count(*)::int as documents from documents');
    await steps.turnOn('nosy');

    const documentId = await steps.upload('Nosy.txt');

    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', documentId, 'plugin:nosy')).toMatchObject({
        lastError: 'permission denied for schema public',
      });
    });
    expect(workerLog.from('Plugins')).toContainEqual({
      level: 'warn',
      message: 'A database query of the plugin nosy failed: permission denied for schema public',
    });
    expect(await readAuditLog(stack.url, stack.cookie, 'doer=plugin:nosy')).toEqual([]);
    expect(await stack.sql('select count(*)::int as documents from documents')).toEqual([
      { documents: Number(before?.documents) + 1 },
    ]);
    await steps.turnOff('nosy');
  });
});

describe('ctx.db in a worker whose SECRETS_KEY differs from the api’s', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addPlugins(folder);
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      workerLogger: workerLog,
      deliveryTimings,
      workerEnv: { SECRETS_KEY: 'b'.repeat(64) },
    });
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('fails the try, logging a line that names the plugin and says to check the key', async () => {
    await steps.turnOn('diary');

    const documentId = await steps.upload('Locked out.txt');

    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', documentId, 'plugin:diary')).toMatchObject({
        lastError: 'password authentication failed for user "plugin_diary"',
      });
    });
    expect(workerLog.from('Plugins')).toContainEqual({
      level: 'warn',
      message:
        'The plugin diary couldn’t sign in to the database: password authentication failed for user "plugin_diary". Check that SECRETS_KEY is the same for the api and the worker.',
    });
    expect(await stack.sql('select body from plugin_diary.notes')).toEqual([]);
  });
});
