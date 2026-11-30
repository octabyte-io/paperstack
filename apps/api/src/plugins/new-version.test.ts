import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readEntriesWithEvents } from '../testing/audit.js';
import { addOtherOrganization } from '../testing/documents.js';
import {
  postPlugin,
  shortPluginTimings,
  startPluginStack,
  type PluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startTestWorker } from '../testing/test-worker.js';

/** A plugin that logs which version of it runs each hook. */
const noteCode = `export default {
  onEnable: async (ctx) => { ctx.log.info(\`\${ctx.plugin.version} on\`); },
  onDisable: async (ctx) => { ctx.log.info(\`\${ctx.plugin.version} off\`); },
};`;

/** Puts version `version` of the note plugin in the folder, as replacing its folder does. */
const noteAt = (folder: TestPluginsFolder, version: string) =>
  folder.add('note', { manifest: testManifest('note', { version }), code: noteCode });

describe('a new plugin version, at api start', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  let workerLog = new RecordingLogger();
  let otherOrganizationId: string;

  beforeAll(async () => {
    await noteAt(folder, '1.0.0');
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    const other = await addOtherOrganization(stack.databaseUrl);
    otherOrganizationId = other.organizationId;
    // Installed (and off) in another organization too.
    await stack.sql(
      `insert into installed_plugins (organization_id, name, version, installed_by)
       values ($1, 'note', '1.0.0', $2)`,
      [other.organizationId, other.userId],
    );
    expect((await post('note/install')).status).toBe(200);
    expect((await post('note/enable', { approvedScopes: [] })).status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  /** Restarts PaperStack, logging the new worker to a fresh logger. */
  async function restart(): Promise<void> {
    workerLog = new RecordingLogger();
    stack = await stack.restart({ workerLogger: workerLog });
  }

  const note = async () =>
    (await fetch(`${stack.url}/api/v1/plugins/note`, { headers: { cookie: stack.cookie } })).json();

  const versionChanges = () =>
    readEntriesWithEvents(stack.url, stack.cookie, 'activity=plugin.version_changed');

  /** The versions saved for the note plugin in each organization, in organization order. */
  const savedVersions = async () =>
    (
      await stack.sql(`select organization_id, version from installed_plugins where name = 'note'`)
    ).reduce<Record<string, unknown>>(
      (versions, row) => ({ ...versions, [String(row.organization_id)]: row.version }),
      {},
    );

  it('takes a newer version in by itself, recorded by System with from and to, and sent as plugin.updated', async () => {
    await noteAt(folder, '1.1.0');

    await restart();

    expect(await note()).toMatchObject({
      version: '1.1.0',
      state: 'enabled',
      installed: { version: '1.1.0', enabled: true },
    });
    const changes = await versionChanges();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      activity: 'plugin.version_changed',
      doer: { kind: 'system', userId: null },
      subject: { kind: 'plugin', id: 'note', name: 'Note' },
      details: { from: '1.0.0', to: '1.1.0' },
      event: {
        name: 'plugin.updated',
        version: 1,
        subject: { kind: 'plugin', id: 'note' },
        data: { changes: { version: { from: '1.0.0', to: '1.1.0' } } },
      },
    });
    expect(await savedVersions()).toEqual({
      [stack.owner.organizationId]: '1.1.0',
      [otherOrganizationId]: '1.1.0',
    });
  });

  it('runs the new version from then on, still on as it was', async () => {
    expect((await post('note/disable')).body).toMatchObject({ warning: null });
    expect((await post('note/enable', { approvedScopes: [] })).status).toBe(200);

    expect(workerLog.from('plugin:note').map(({ message }) => message)).toEqual([
      '1.1.0 off',
      '1.1.0 on',
    ]);
  });

  it('takes an older version in the same way, to roll back', async () => {
    await noteAt(folder, '1.0.1');

    await restart();

    expect(await note()).toMatchObject({ version: '1.0.1', installed: { version: '1.0.1' } });
    const [rollBack] = await versionChanges();
    expect(rollBack).toMatchObject({
      doer: { kind: 'system' },
      details: { from: '1.1.0', to: '1.0.1' },
      event: { data: { changes: { version: { from: '1.1.0', to: '1.0.1' } } } },
    });
  });

  it('writes nothing when the version stayed the same', async () => {
    await restart();

    expect(await versionChanges()).toHaveLength(2);
  });

  it('leaves the saved version as it is, held off, when the worker found the new version’s code can’t be read', async () => {
    await folder.add('note', {
      manifest: testManifest('note', { version: '1.2.0' }),
      code: `export default { events: { 'document.created': async () => {} } };`,
    });
    // The worker starts on the new folder before the api does, and notes what its code showed.
    const earlyLog = new RecordingLogger();
    const early = await startTestWorker({
      databaseUrl: stack.databaseUrl,
      storageFolder: stack.storageFolder,
      queuePrefix: stack.queuePrefix,
      pluginTimings: shortPluginTimings(),
      logger: earlyLog,
      env: { PLUGINS_PATH: folder.path },
    });
    await expect
      .poll(() => earlyLog.from('Plugins').map(({ message }) => message))
      .toContainEqual(expect.stringContaining('The plugin note can’t be read'));
    await early.close();

    await restart();

    expect(await savedVersions()).toEqual({
      [stack.owner.organizationId]: '1.0.1',
      [otherOrganizationId]: '1.0.1',
    });
    expect(await versionChanges()).toHaveLength(2);
    expect(await note()).toMatchObject({
      state: 'cant_be_read',
      version: '1.0.1',
      installed: { version: '1.0.1', enabled: true },
    });
  });
});
