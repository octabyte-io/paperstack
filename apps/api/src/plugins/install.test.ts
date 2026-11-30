import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordedEntries, readEntriesWithEvents } from '../testing/audit.js';
import { addOtherOrganization } from '../testing/documents.js';
import {
  callPlugin,
  postPlugin,
  startPluginStack,
  type PluginStack,
  shortPluginTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startUploadHarness } from '../testing/upload-harness.js';

/** Small plugins, each showing one way an `onInstall` can behave. */
const plugins = {
  // Says, through its log, what its environment holds.
  spy: `export default {
    onInstall: async (ctx) => { ctx.log.info('Environment: ' + JSON.stringify(process.env)); },
  };`,
  // Fails.
  thrower: `export default {
    onInstall: async () => { throw new Error('The printer is on fire'); },
  };`,
  // Never ends, but says when its signal fires.
  hanger: `export default {
    onInstall: (ctx) => new Promise(() => {
      ctx.signal.addEventListener('abort', () => ctx.log.warn('Told to stop'));
    }),
  };`,
  // Takes a second, saying when it starts.
  slow: `export default {
    onInstall: async (ctx) => {
      ctx.log.info('Started');
      await new Promise((resolve) => setTimeout(resolve, 1000));
    },
  };`,
};

describe('POST /api/v1/plugins/:name/install', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  /** An outside service a plugin calls, answering every call with a greeting. */
  let outside: Server;

  beforeAll(async () => {
    outside = createServer((request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ greeting: `Hello from ${String(request.url)}` }));
    });
    await new Promise<void>((resolve) => outside.listen(0, '127.0.0.1', resolve));
    const { port } = outside.address() as AddressInfo;
    // Calls the outside service with the global fetch and logs its answer.
    await folder.add('caller', {
      manifest: testManifest('caller'),
      code: `export default {
        onInstall: async (ctx) => {
          const answer = await fetch('http://127.0.0.1:${String(port)}/weather', { signal: ctx.signal });
          ctx.log.info(answer.status + ' ' + (await answer.json()).greeting);
        },
      };`,
    });
    await folder.addHello();
    for (const [name, code] of Object.entries(plugins)) {
      await folder.add(name, { manifest: testManifest(name), code });
    }
    await folder.add('too-new', { manifest: testManifest('too-new', { paperstack: '>=99' }) });
    await folder.add('garbled', { manifest: '{ "name": "garbled", ' });
    await folder.add('bad-settings', {
      manifest: testManifest('bad-settings', {
        settings: [{ key: 'pages', type: 'number', label: 'Pages', min: 10, default: 5 }],
      }),
    });
    await folder.add('good-settings', {
      manifest: testManifest('good-settings', {
        settings: [{ key: 'pages', type: 'number', label: 'Pages', min: 10, default: 10 }],
      }),
    });
    await folder.add('partner', { manifest: testManifest('partner') });
    await folder.add('dependent', {
      manifest: testManifest('dependent', {
        requires: { 'not-here': '^2.0.0', partner: '>=1.0.0' },
      }),
    });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
  });

  afterAll(async () => {
    await stack.stop();
    await new Promise((resolve) => outside.close(resolve));
  });

  const install = (name: string) => postPlugin(stack.url, stack.cookie, `${name}/install`);

  const stateOf = async (name: string): Promise<unknown> =>
    (await callPlugin(stack.url, stack.cookie, 'GET', name)).body.state;

  const installedRows = async () =>
    (
      await stack.sql(
        'select name from installed_plugins where organization_id = $1 order by name',
        [stack.owner.organizationId],
      )
    ).map(({ name }) => String(name));

  it('runs Hello’s onInstall in the worker, logs its line under its name, and saves it installed and off', async () => {
    const answer = await install('hello');

    expect(answer).toMatchObject({
      status: 200,
      body: {
        name: 'hello',
        state: 'installed',
        installed: {
          version: '1.0.0',
          enabled: false,
          installedBy: { id: stack.owner.userId, name: 'Ann Lee', deactivated: false },
          switchedAt: null,
          switchedBy: null,
          approvedScopes: [],
          approvedAt: null,
          approvedBy: null,
        },
      },
    });
    expect(workerLog.from('plugin:hello')).toEqual([
      {
        level: 'log',
        message: `Hello 1.0.0 is installed in organization ${stack.owner.organizationId}`,
      },
    ]);
    const listed = await fetch(`${stack.url}/api/v1/plugins`, {
      headers: { cookie: stack.cookie },
    });
    const { plugins: list } = (await listed.json()) as {
      plugins: { name: string; state: string }[];
    };
    expect(list.find(({ name }) => name === 'hello')?.state).toBe('installed');
  });

  it('records plugin.installed by the installer, with the display name, and sends its event', async () => {
    const [entry] = await readEntriesWithEvents(
      stack.url,
      stack.cookie,
      'activity=plugin.installed',
    );

    expect(entry).toMatchObject({
      activity: 'plugin.installed',
      doer: { kind: 'person', userId: stack.owner.userId },
      subject: { kind: 'plugin', id: 'hello', name: 'Hello' },
      details: { version: '1.0.0', keptData: false },
      event: {
        name: 'plugin.installed',
        version: 1,
        subject: { kind: 'plugin', id: 'hello' },
        data: { version: '1.0.0', keptData: false },
      },
    });
  });

  it('runs the plugin with an empty environment: none of the worker’s settings reach it', async () => {
    expect((await install('spy')).status).toBe(200);

    expect(workerLog.from('plugin:spy')).toEqual([{ level: 'log', message: 'Environment: {}' }]);
  });

  it('lets the plugin call an outside service with the global fetch', async () => {
    expect((await install('caller')).status).toBe(200);

    expect(workerLog.from('plugin:caller')).toEqual([
      { level: 'log', message: '200 Hello from /weather' },
    ]);
  });

  it('saves nothing when onInstall throws, and says why', async () => {
    const answer = await install('thrower');

    expect(answer).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_step_failed',
        detail: expect.stringContaining('The printer is on fire') as unknown,
      },
    });
    expect(await stateOf('thrower')).toBe('available');
  });

  it('fires the signal at the time limit, stops the hook, saves nothing and says so', async () => {
    const answer = await install('hanger');

    expect(answer).toMatchObject({
      status: 422,
      body: {
        code: 'plugin_step_timed_out',
        detail: expect.stringContaining(
          `${String(shortPluginTimings().callLimitMs / 1000)} seconds`,
        ) as unknown,
      },
    });
    expect(workerLog.from('plugin:hanger')).toEqual([{ level: 'warn', message: 'Told to stop' }]);
    expect(await stateOf('hanger')).toBe('available');
  });

  it('can’t install a plugin that doesn’t fit, can’t be read, or is installed already', async () => {
    expect(await install('too-new')).toMatchObject({
      status: 409,
      body: { code: 'plugin_doesnt_fit' },
    });
    expect(await install('garbled')).toMatchObject({
      status: 404,
      body: { code: 'plugin_not_found' },
    });
    expect(await install('hello')).toMatchObject({
      status: 409,
      body: { code: 'plugin_already_installed' },
    });
    expect(workerLog.from('plugin:hello')).toHaveLength(1);
  });

  it('can’t install a plugin whose settings list breaks the rules, and shows it as can’t be read with the problem', async () => {
    expect(await install('bad-settings')).toMatchObject({
      status: 404,
      body: { code: 'plugin_not_found' },
    });
    const list = await fetch(`${stack.url}/api/v1/plugins`, { headers: { cookie: stack.cookie } });
    const { unreadable } = (await list.json()) as { unreadable: unknown[] };

    expect(unreadable).toContainEqual({
      folder: 'bad-settings',
      problems: ['Setting `pages`: default 5 is below min 10'],
    });
    expect(await stateOf('good-settings')).toBe('available');
  });

  it('refuses a second change to the same plugin while one is running', async () => {
    const first = install('slow');
    await expect.poll(() => workerLog.from('plugin:slow')).toHaveLength(1);

    expect(await install('slow')).toMatchObject({
      status: 409,
      body: {
        code: 'plugin_change_in_progress',
        detail: 'Someone else is changing this plugin, try again.',
      },
    });
    expect((await first).status).toBe(200);
  });

  it('installs a plugin whose needed plugins aren’t running, and answers its unmet needs', async () => {
    // Partner is installed and on in another organization only.
    const other = await addOtherOrganization(stack.databaseUrl);
    await stack.sql(
      `insert into installed_plugins (organization_id, name, version, installed_by, enabled)
       values ($1, 'partner', '1.0.0', $2, true)`,
      [other.organizationId, other.userId],
    );

    expect(await install('dependent')).toMatchObject({
      status: 200,
      body: {
        state: 'installed',
        unmetNeeds: [
          {
            name: 'not-here',
            displayName: 'not-here',
            range: '^2.0.0',
            problem: 'missing',
            version: '',
          },
          {
            name: 'partner',
            displayName: 'Partner',
            range: '>=1.0.0',
            problem: 'not_installed',
            version: '1.0.0',
          },
        ],
      },
    });
  });

  it('wrote one entry for each install that went through', async () => {
    const entries = (await recordedEntries(stack.url, stack.cookie)).filter(
      ({ activity }) => activity === 'plugin.installed',
    );

    expect(entries.map(({ subject }) => subject.id).sort()).toEqual([
      'caller',
      'dependent',
      'hello',
      'slow',
      'spy',
    ]);
    expect(await installedRows()).toEqual(['caller', 'dependent', 'hello', 'slow', 'spy']);
  });
});

describe('installing while the worker is down', () => {
  const folder = TestPluginsFolder.make();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    await folder.addHello();
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      pluginTimings: shortPluginTimings(),
    });
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('saves nothing and says the worker isn’t answering', async () => {
    expect(await postPlugin(harness.url, harness.cookie, 'hello/install')).toMatchObject({
      status: 503,
      body: { code: 'plugin_worker_down' },
    });
    expect(await harness.sql('select * from installed_plugins')).toEqual([]);
    expect(await harness.sql("select * from audit_entries where activity like 'plugin.%'")).toEqual(
      [],
    );
    expect(await harness.sql('select * from events')).toEqual([]);
  });
});
