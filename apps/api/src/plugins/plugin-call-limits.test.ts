import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addGreeter, callRunsOf, signalsFiredOf } from '../testing/call-plugins.js';
import { addDocuments } from '../testing/documents.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, shortPluginTimings, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// Plugin calls kept in bounds (ADR 0086), seen from outside: the real api and worker with short
// plugin timings (a call may take 3 seconds, then gets a second's grace before its process is
// restarted), and the test-only plugin Greeter, whose input says how a call misbehaves.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 20_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

/** Runs `call` of plugin `plugin` with `body` as `cookie` at `url`: the status and parsed body. */
async function runCall(
  url: string,
  cookie: string,
  plugin: string,
  call: string,
  body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${url}/api/v1/plugin-calls/${plugin}/${call}`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe('a plugin call’s limits', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  let documentId: string;

  beforeAll(async () => {
    await addGreeter(folder);
    await addGreeter(folder, 'other');
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    await steps.turnOn('greeter', ['documents:read']);
    await steps.turnOn('other', ['documents:read']);
    [documentId = ''] = await addDocuments(stack.databaseUrl, stack.owner, 1);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const run = (plugin: string, input: unknown = null) =>
    runCall(stack.url, stack.cookie, plugin, 'greet', { documentId, input });

  it('answers 504 plugin_call_timed_out at the time limit, the call’s signal fired', async () => {
    const [own = ''] = await addDocuments(stack.databaseUrl, stack.owner, 1);

    expect(
      await runCall(stack.url, stack.cookie, 'greeter', 'greet', {
        documentId: own,
        input: { does: 'waits' },
      }),
    ).toMatchObject({
      status: 504,
      body: {
        code: 'plugin_call_timed_out',
        detail: 'Greet of Greeter took longer than 3 seconds.',
      },
    });
    await waitUntil(() => {
      expect(signalsFiredOf(workerLog)).toContain(own);
    });
  });

  it('restarts the process of a call still running past its grace, and the plugin answers the next call', async () => {
    const before = callRunsOf(workerLog).length;

    expect(await run('greeter', { does: 'ignores' })).toMatchObject({
      status: 504,
      body: { code: 'plugin_call_timed_out' },
    });
    const [stuck] = callRunsOf(workerLog).slice(before);
    await waitUntil(async () => {
      expect(await run('greeter')).toMatchObject({ status: 200 });
      expect(callRunsOf(workerLog).at(-1)?.pid).not.toBe(stuck?.pid);
    });
  });

  it('answers the 21st call at once of one plugin with 429, while another plugin’s call still runs', async () => {
    const before = callRunsOf(workerLog).length;
    const waiting = Array.from({ length: 20 }, () => run('greeter', { does: 'waits' }));
    await waitUntil(() => {
      expect(callRunsOf(workerLog).length - before).toBe(20);
    });

    expect(await run('greeter')).toMatchObject({
      status: 429,
      body: { code: 'plugin_too_many_calls' },
    });
    expect(await run('other')).toMatchObject({ status: 200 });
    expect((await Promise.all(waiting)).map(({ status }) => status)).toEqual(
      Array.from({ length: 20 }, () => 504),
    );
    expect(await run('greeter')).toMatchObject({ status: 200 });
  });
});

describe('a plugin call with no worker running', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const folder = TestPluginsFolder.make();

  beforeAll(async () => {
    await addGreeter(folder);
    harness = await startUploadHarness({
      env: { PLUGINS_PATH: folder.path },
      pluginTimings: shortPluginTimings(),
    });
    await harness.sql(
      `insert into installed_plugins (organization_id, name, version, enabled, approved_scopes, installed_by, switched_by, switched_at)
       values ($1, 'greeter', '1.0.0', true, '{documents:read}', $2, $2, now())`,
      [harness.owner.organizationId, harness.owner.userId],
    );
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('answers 503 plugin_unavailable', async () => {
    const [documentId] = await addDocuments(harness.databaseUrl, harness.owner, 1);

    expect(
      await runCall(harness.url, harness.cookie, 'greeter', 'greet', { documentId }),
    ).toMatchObject({
      status: 503,
      body: { code: 'plugin_unavailable', detail: 'Greeter can’t answer right now, try again.' },
    });
  });
});
