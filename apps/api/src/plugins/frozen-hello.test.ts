import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { callApi } from '../testing/folder-access.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  type PluginStack,
  pluginCallAnswer,
  roomyPluginTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { frozenHello, TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';

// The built plugin folder is a promise (ADR 0145): a folder built with 1.0 tools installs and runs
// on any 1.x. The frozen built Hello, committed as `paperstack build` wrote it and never rebuilt in
// 1.x, goes in as an admin drops it in, through the same install path as any plugin: it installs,
// its migrations run, its handler hears an event, its call answers and its UI file is served.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 15_000, interval: 50 });

describe('the frozen built Hello', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  /** Each line the frozen Hello logged, with the organization's id swapped for `<organization>`. */
  const helloLines = () =>
    workerLog
      .from(`plugin:${frozenHello}`)
      .map(({ message }) => message.replace(/[0-9a-f-]{36}$/u, '<organization>'));

  beforeAll(async () => {
    await folder.addFrozenHello();
    stack = await startPluginStack({
      folder,
      timings: roomyPluginTimings(),
      workerLogger: workerLog,
    });
    await steps.turnOn(frozenHello, ['documents:read']);
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('installs and turns on, running its own hooks', async () => {
    await waitUntil(() => {
      expect(helloLines()).toEqual(
        expect.arrayContaining([
          'Hello 1.0.0 is installed in organization <organization>',
          'Hello 1.0.0 is on in organization <organization>',
        ]),
      );
    });
  });

  it('ran its migrations into its own schema', async () => {
    const rows = await stack.sql(
      `select to_regclass('plugin_frozen_hello.greetings')::text as "table"`,
    );

    expect(rows).toEqual([{ table: 'plugin_frozen_hello.greetings' }]);
  });

  it('hears a new document and answers its call on it', async () => {
    const documentId = await steps.upload('notes.txt');

    await waitUntil(() => {
      expect(helloLines()).toContain(`Hello heard that document ${documentId} was created`);
    });
    expect(
      await pluginCallAnswer(stack.url, { cookie: stack.cookie }, frozenHello, 'hello', {
        documentId,
      }),
    ).toEqual({ status: 200, body: { answer: { message: 'Hello, Ann Lee!' } } });
  });

  it('has its UI file served in its frame page', async () => {
    const listed = await callApi(stack.url, stack.cookie, 'GET', '/api/v1/plugin-ui');
    const { plugins } = JSON.parse(listed.text) as {
      plugins: { name: string; frame: string | null; sections: { key: string }[] }[];
    };
    const entry = plugins.find(({ name }) => name === frozenHello);
    expect(entry?.sections).toEqual([expect.objectContaining({ key: 'hello', title: 'Hello' })]);

    const page = await fetch(`${stack.url}${String(entry?.frame)}`, {
      headers: { cookie: stack.cookie },
    });

    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Hello from the frozen Hello, ');
  });
});
