import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readEntriesWithEvents } from '../testing/audit.js';
import {
  postPlugin,
  startPluginStack,
  type PluginStack,
  shortPluginTimings,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { filePart, startUploadHarness } from '../testing/upload-harness.js';

/** Small plugins, each showing one way an `onDisable` can behave. */
const plugins = {
  // Fails.
  thrower: `export default {
    onDisable: async () => { throw new Error('The printer is on fire'); },
  };`,
  // Never ends.
  hanger: `export default { onDisable: () => new Promise(() => {}) };`,
};

// Hears new documents, and its clean-up says it started, then never ends.
const slowListener = `export default {
  events: { 'document.created': async () => {} },
  onDisable: (ctx) => { ctx.log.info('Cleaning up'); return new Promise(() => {}); },
};`;

const waitUntil = (check: () => unknown, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

const warningOf = (problem: string) =>
  `Turned off, but the plugin’s clean-up step failed: ${problem}`;

describe('POST /api/v1/plugins/:name/disable', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;

  beforeAll(async () => {
    await folder.addHello();
    for (const [name, code] of Object.entries(plugins)) {
      await folder.add(name, { manifest: testManifest(name), code });
    }
    await folder.add('loner', { manifest: testManifest('loner') });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    for (const name of ['hello', 'thrower', 'hanger', 'loner']) {
      expect((await post(`${name}/install`)).status).toBe(200);
    }
    for (const name of ['thrower', 'hanger']) {
      expect((await post(`${name}/enable`, { approvedScopes: [] })).status).toBe(200);
    }
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  it('installs, turns on and turns off Hello, which keeps its approval, and asks nothing new to turn on again', async () => {
    const enabled = await post('hello/enable', { approvedScopes: ['documents:read'] });
    const { approvedAt } = (enabled.body as { installed: { approvedAt: string } }).installed;

    const disabled = await post('hello/disable');

    const ann = { id: stack.owner.userId, name: 'Ann Lee', deactivated: false };
    expect(disabled).toMatchObject({
      status: 200,
      body: {
        warning: null,
        plugin: {
          name: 'hello',
          state: 'installed',
          installed: {
            enabled: false,
            switchedBy: ann,
            approvedScopes: ['documents:read'],
            approvedBy: ann,
            approvedAt,
          },
        },
      },
    });
    expect(workerLog.from('plugin:hello').at(-1)).toEqual({
      level: 'log',
      message: `Hello 1.0.0 is off in organization ${stack.owner.organizationId}`,
    });

    const again = await post('hello/enable', { approvedScopes: [] });

    expect(again).toMatchObject({
      status: 200,
      body: { state: 'enabled', installed: { approvedScopes: ['documents:read'], approvedAt } },
    });
    expect((await post('hello/disable')).status).toBe(200);
  });

  it('records plugin.disabled, with a clean-up that went well, and sends its event', async () => {
    const [entry] = await readEntriesWithEvents(
      stack.url,
      stack.cookie,
      'activity=plugin.disabled',
    );

    expect(entry).toMatchObject({
      activity: 'plugin.disabled',
      doer: { kind: 'person', userId: stack.owner.userId },
      subject: { kind: 'plugin', id: 'hello', name: 'Hello' },
      details: { version: '1.0.0', cleanUpFailed: false },
      event: {
        name: 'plugin.disabled',
        version: 2,
        subject: { kind: 'plugin', id: 'hello' },
        data: {},
      },
    });
  });

  it('turns the plugin off all the same when onDisable fails, with a warning the entry notes', async () => {
    const answer = await post('thrower/disable');

    expect(answer).toMatchObject({
      status: 200,
      body: { warning: warningOf('The printer is on fire'), plugin: { state: 'installed' } },
    });
    const [entry] = await readEntriesWithEvents(
      stack.url,
      stack.cookie,
      'activity=plugin.disabled',
    );
    expect(entry).toMatchObject({
      subject: { id: 'thrower' },
      details: { cleanUpFailed: true, cleanUpProblem: 'The printer is on fire' },
    });
  });

  it('turns the plugin off all the same when onDisable takes too long', async () => {
    const answer = await post('hanger/disable');

    expect(answer).toMatchObject({
      status: 200,
      body: {
        warning: warningOf(
          `It took longer than ${String(shortPluginTimings().callLimitMs / 1000)} seconds, so it was stopped.`,
        ),
        plugin: { state: 'installed' },
      },
    });
  });

  it('can’t turn off a plugin that is off already, isn’t installed, or isn’t there', async () => {
    expect(await post('loner/disable')).toMatchObject({
      status: 409,
      body: { code: 'plugin_already_disabled' },
    });
    expect(await post('nowhere/disable')).toMatchObject({
      status: 404,
      body: { code: 'plugin_not_found' },
    });
  });
});

describe('turning a plugin off while the worker is down', () => {
  const folder = TestPluginsFolder.make();
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;

  beforeAll(async () => {
    await folder.addHello();
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      pluginTimings: shortPluginTimings(),
    });
    await harness.sql(
      `insert into installed_plugins (organization_id, name, version, installed_by, enabled)
       values ($1, 'hello', '1.0.0', $2, true)`,
      [harness.owner.organizationId, harness.owner.userId],
    );
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('still turns it off, with a warning the entry notes', async () => {
    const answer = await postPlugin(harness.url, harness.cookie, 'hello/disable');

    expect(answer).toMatchObject({
      status: 200,
      body: { warning: warningOf('The worker isn’t answering.'), plugin: { state: 'installed' } },
    });
    const [entry] = await readEntriesWithEvents(
      harness.url,
      harness.cookie,
      'activity=plugin.disabled',
    );
    expect(entry).toMatchObject({
      details: { cleanUpFailed: true, cleanUpProblem: 'The worker isn’t answering.' },
      event: { name: 'plugin.disabled' },
    });
  });

  it('refuses a plugin that isn’t installed', async () => {
    await harness.sql('delete from installed_plugins');

    expect(await postPlugin(harness.url, harness.cookie, 'hello/disable')).toMatchObject({
      status: 409,
      body: { code: 'plugin_not_installed' },
    });
  });
});

describe('turning off a plugin whose clean-up step takes its time', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;

  beforeAll(async () => {
    await folder.add('slow-listener', {
      manifest: testManifest('slow-listener', {
        scopes: ['documents:read'],
        events: ['document.created'],
      }),
      code: slowListener,
    });
    const timings = shortPluginTimings();
    timings.callLimitMs = 12_000;
    timings.answerLimitMs = 20_000;
    stack = await startPluginStack({ folder, workerLogger: workerLog, timings });
    expect((await post('slow-listener/install')).status).toBe(200);
    const enabled = await post('slow-listener/enable', { approvedScopes: ['documents:read'] });
    expect(enabled.status).toBe(200);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const post = (path: string, body?: unknown) => postPlugin(stack.url, stack.cookie, path, body);

  it('keeps reading new events for every other handler while a clean-up step takes its time', async () => {
    let answered = false;
    const disabling = post('slow-listener/disable').then((answer) => {
      answered = true;
      return answer;
    });
    await waitUntil(() => {
      expect(workerLog.from('plugin:slow-listener')).toContainEqual({
        level: 'log',
        message: 'Cleaning up',
      });
    });

    const upload = await stack.upload([filePart('Note.txt', 'hello', 'text/plain')]);
    expect(upload.status).toBe(201);
    // Well inside the clean-up step's limit.
    await waitUntil(async () => {
      const marks = await stack.sql(
        `select m.handler from event_done_marks m join events e on e.id = m.event_id
         where e.name = 'document.created' and e.subject_id = $1 and e.read_at is not null`,
        [String(upload.body.id)],
      );
      expect(marks.map(({ handler }) => String(handler))).toContain('thumbnail');
    }, 8000);

    expect(answered).toBe(false);
    expect((await disabling).status).toBe(200);
  });
});
