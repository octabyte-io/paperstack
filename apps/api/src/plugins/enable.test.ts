import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readEntriesWithEvents, recordedEntries } from '../testing/audit.js';
import {
  postPlugin,
  startPluginStack,
  type PluginStack,
  shortPluginTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startUploadHarness } from '../testing/upload-harness.js';

/** Small plugins, each showing one way an `onEnable` can behave. */
const plugins = {
  // Fails.
  thrower: `export default {
    onEnable: async () => { throw new Error('The printer is on fire'); },
  };`,
  // Never ends.
  hanger: `export default { onEnable: () => new Promise(() => {}) };`,
  // Says so when turned on.
  scoped: `export default { onEnable: async (ctx) => { ctx.log.info('On'); } };`,
};

describe('POST /api/v1/plugins/:name/enable', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;

  beforeAll(async () => {
    await folder.addHello();
    await folder.add('thrower', { manifest: testManifest('thrower'), code: plugins.thrower });
    await folder.add('hanger', { manifest: testManifest('hanger'), code: plugins.hanger });
    await folder.add('scoped', {
      manifest: testManifest('scoped', { scopes: ['documents:read', 'tags:write'] }),
      code: plugins.scoped,
    });
    await folder.add('loner', { manifest: testManifest('loner') });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    for (const name of ['hello', 'thrower', 'hanger', 'scoped']) {
      expect((await post(`${name}/install`)).status).toBe(200);
    }
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  async function installedOf(name: string): Promise<Record<string, unknown>> {
    const response = await fetch(`${stack.url}/api/v1/plugins/${name}`, {
      headers: { cookie: stack.cookie },
    });
    const { state, installed } = (await response.json()) as {
      state: string;
      installed: Record<string, unknown>;
    };
    return { state, ...installed };
  }

  it('runs Hello’s onEnable, then saves it on with the approved scopes, who and when', async () => {
    const answer = await post('hello/enable', { approvedScopes: ['documents:read'] });

    const ann = { id: stack.owner.userId, name: 'Ann Lee', deactivated: false };
    expect(answer).toMatchObject({
      status: 200,
      body: {
        name: 'hello',
        state: 'enabled',
        installed: {
          enabled: true,
          switchedBy: ann,
          switchedAt: expect.any(String) as unknown,
          approvedScopes: ['documents:read'],
          approvedBy: ann,
          approvedAt: expect.any(String) as unknown,
        },
      },
    });
    expect(workerLog.from('plugin:hello').at(-1)).toEqual({
      level: 'log',
      message: `Hello 1.0.0 is on in organization ${stack.owner.organizationId}`,
    });
    const listed = await fetch(`${stack.url}/api/v1/plugins`, {
      headers: { cookie: stack.cookie },
    });
    const { plugins: list } = (await listed.json()) as {
      plugins: { name: string; state: string }[];
    };
    expect(list.find(({ name }) => name === 'hello')?.state).toBe('enabled');
  });

  it('records plugin.enabled with the approved scopes, and sends its event', async () => {
    const [entry] = await readEntriesWithEvents(stack.url, stack.cookie, 'activity=plugin.enabled');

    expect(entry).toMatchObject({
      activity: 'plugin.enabled',
      doer: { kind: 'person', userId: stack.owner.userId },
      subject: { kind: 'plugin', id: 'hello', name: 'Hello' },
      details: { version: '1.0.0', approvedScopes: ['documents:read'] },
      event: {
        name: 'plugin.enabled',
        version: 1,
        subject: { kind: 'plugin', id: 'hello' },
        data: { approvedScopes: ['documents:read'] },
      },
    });
  });

  it('turns nothing on without the approval of every scope asked for, or with one not asked for', async () => {
    expect(await post('scoped/enable', { approvedScopes: ['documents:read'] })).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_scopes_not_approved',
        detail: 'Turning Scoped on needs the approval of tags:write.',
      },
    });
    expect(
      await post('scoped/enable', {
        approvedScopes: ['documents:read', 'tags:write', 'trash:delete'],
      }),
    ).toMatchObject({
      status: 422,
      body: { code: 'plugin_scopes_not_approved', detail: 'Scoped doesn’t ask for trash:delete.' },
    });
    expect(await post('scoped/enable')).toMatchObject({ status: 400 });

    expect(workerLog.from('plugin:scoped')).toEqual([]);
    expect(await installedOf('scoped')).toMatchObject({
      state: 'installed',
      approvedScopes: [],
      approvedAt: null,
    });
  });

  it('turns on a plugin asking for several scopes once all are approved, in any order', async () => {
    const answer = await post('scoped/enable', {
      approvedScopes: ['tags:write', 'documents:read'],
    });

    expect(answer).toMatchObject({
      status: 200,
      body: { installed: { approvedScopes: ['documents:read', 'tags:write'] } },
    });
    expect(workerLog.from('plugin:scoped')).toEqual([{ level: 'log', message: 'On' }]);
  });

  it('changes nothing when onEnable fails, and says why', async () => {
    expect(await post('thrower/enable', { approvedScopes: [] })).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_step_failed',
        detail: 'Thrower’s turn-on step failed: The printer is on fire',
      },
    });
    expect(await installedOf('thrower')).toMatchObject({
      state: 'installed',
      enabled: false,
      switchedAt: null,
    });
  });

  it('changes nothing when onEnable takes too long, and says so', async () => {
    expect(await post('hanger/enable', { approvedScopes: [] })).toMatchObject({
      status: 422,
      body: { code: 'plugin_step_timed_out' },
    });
    expect(await installedOf('hanger')).toMatchObject({ state: 'installed', enabled: false });
  });

  it('can’t turn on a plugin that isn’t installed, is on already, or isn’t there', async () => {
    expect(await post('loner/enable', { approvedScopes: [] })).toMatchObject({
      status: 409,
      body: { code: 'plugin_not_installed' },
    });
    expect(await post('hello/enable', { approvedScopes: [] })).toMatchObject({
      status: 409,
      body: { code: 'plugin_already_enabled' },
    });
    expect(await post('nowhere/enable', { approvedScopes: [] })).toMatchObject({
      status: 404,
      body: { code: 'plugin_not_found' },
    });
  });

  it('wrote one entry for each plugin turned on', async () => {
    const entries = (await recordedEntries(stack.url, stack.cookie)).filter(
      ({ activity }) => activity === 'plugin.enabled',
    );

    expect(entries.map(({ subject }) => subject.id).sort()).toEqual(['hello', 'scoped']);
  });
});

describe('turning a plugin on while the worker is down', () => {
  const folder = TestPluginsFolder.make();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    await folder.addHello();
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      pluginTimings: shortPluginTimings(),
    });
    await harness.sql(
      `insert into installed_plugins (organization_id, name, version, installed_by)
       values ($1, 'hello', '1.0.0', $2)`,
      [harness.owner.organizationId, harness.owner.userId],
    );
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('changes nothing and says the worker isn’t answering', async () => {
    const answer = await postPlugin(harness.url, harness.cookie, 'hello/enable', {
      approvedScopes: ['documents:read'],
    });

    expect(answer).toMatchObject({ status: 503, body: { code: 'plugin_worker_down' } });
    expect(
      await harness.sql('select enabled, approved_scopes, approved_at from installed_plugins'),
    ).toEqual([{ enabled: false, approved_scopes: [], approved_at: null }]);
    expect(await harness.sql("select * from audit_entries where activity like 'plugin.%'")).toEqual(
      [],
    );
    expect(await harness.sql('select * from events')).toEqual([]);
  });
});
