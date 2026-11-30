import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { addCaller, calledBy } from '../testing/calling-plugins.js';
import { limitFolder } from '../testing/folder-access.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, shortPluginTimings, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';
import { TestClock } from '../testing/test-clock.js';

// `ctx.api` in a plugin's event handler (ADR 0072, ADR 0078), seen from outside: the real api and
// worker, test-only calling plugins in their own processes calling PaperStack through `ctx.api` and
// logging how each call went, and the audit log naming the plugin as the doer.

const waitUntil = <T>(check: () => T | Promise<T>, timeout = 15_000) =>
  vi.waitFor(check, { timeout, interval: 50 });

const hour = 60 * 60 * 1000;

describe('ctx.api in an event handler', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  const clock = new TestClock();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addCaller(folder, 'caller', ['documents:write']);
    await addCaller(folder, 'reader', ['documents:read']);
    const timings = shortPluginTimings();
    timings.callLimitMs = 3000;
    timings.stopGraceMs = 500;
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      clock,
      timings,
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** The calls plugin `name` made for the events of document `documentId`, once `count` are in. */
  const callsOf = (name: string, documentId: string, count: number) =>
    waitUntil(() => {
      const calls = calledBy(workerLog, name).filter((call) => call.documentId === documentId);
      expect(calls.length).toBeGreaterThanOrEqual(count);
      return calls.map(({ step, outcome }) => ({ step, outcome }));
    });

  it('calls the API signed in as the plugin, and its change is recorded with the plugin as doer', async () => {
    await steps.turnOn('caller', ['documents:write']);
    const documentId = await steps.upload('rename me.txt');

    expect(await callsOf('caller', documentId, 2)).toEqual([
      { step: 'read', outcome: 'ok' },
      { step: 'rename', outcome: 'ok' },
    ]);
    const entries = await readAuditLog(stack.url, stack.cookie, 'activity=document.edited');
    expect(entries.find(({ subject }) => subject.id === documentId)?.doer).toMatchObject({
      kind: 'plugin',
      userId: null,
      name: 'Caller',
      pluginName: 'caller',
      pluginVersion: '1.0.0',
    });
    await steps.turnOff('caller');
  });

  it('keeps working across a token renewal, with no 401', async () => {
    await steps.turnOn('caller', ['documents:write']);
    const before = await steps.upload('before renewal.txt');
    expect(await callsOf('caller', before, 1)).toEqual([{ step: 'read', outcome: 'ok' }]);

    // Past the renewal point and past the first token's hour.
    clock.set(new Date(clock.now().getTime() + 50 * 60 * 1000));
    const pastRenewal = await steps.upload('past renewal.txt');
    clock.set(new Date(clock.now().getTime() + hour));
    const pastExpiry = await steps.upload('past expiry.txt');

    expect(await callsOf('caller', pastRenewal, 1)).toEqual([{ step: 'read', outcome: 'ok' }]);
    expect(await callsOf('caller', pastExpiry, 1)).toEqual([{ step: 'read', outcome: 'ok' }]);
    await steps.turnOff('caller');
  });

  it('stops its calls when ctx.signal fires, but not a call given its own signal', async () => {
    await steps.turnOn('caller', ['documents:write']);
    const documentId = await steps.upload('signal.txt');

    expect(await callsOf('caller', documentId, 3)).toEqual([
      { step: 'read', outcome: 'ok' },
      { step: 'after signal', outcome: { status: null, code: null, name: 'AbortError' } },
      { step: 'own signal', outcome: 'ok' },
    ]);
    await steps.turnOff('caller');
  });

  it('is refused a delete past its scopes, and finds nothing in a limited folder', async () => {
    const open = await steps.upload('Open.txt');
    const payroll = await steps.makeFolder('Payroll');
    await limitFolder(stack.url, stack.cookie, payroll, []);
    const inPayroll = await steps.upload('Salaries.txt', payroll);

    await steps.turnOn('reader', ['documents:read']);
    const readerAsks = await steps.upload(`delete ${open}.txt`);
    expect(await callsOf('reader', readerAsks, 2)).toContainEqual({
      step: 'delete',
      outcome: { status: 403, code: 'insufficient_scope', name: 'PaperStackError' },
    });
    await steps.turnOff('reader');

    await steps.turnOn('caller', ['documents:write']);
    const callerAsks = await steps.upload(`delete ${inPayroll}.txt`);
    expect(await callsOf('caller', callerAsks, 2)).toContainEqual({
      step: 'delete',
      outcome: { status: 404, code: 'document_not_found', name: 'PaperStackError' },
    });
    await steps.turnOff('caller');
  });

  it('loses the token its process holds when turned off, and gets a fresh one when turned on again', async () => {
    await steps.turnOn('caller', ['documents:write']);
    const waiting = await steps.upload('wait for off.txt');
    await callsOf('caller', waiting, 2);

    await steps.turnOff('caller');

    await waitUntil(() => {
      const calls = calledBy(workerLog, 'caller').filter((call) => call.documentId === waiting);
      expect(calls.at(-1)?.outcome).toEqual({
        status: 401,
        code: 'invalid_token',
        name: 'PaperStackError',
      });
    });

    await steps.turnOn('caller', ['documents:write']);
    const onAgain = await steps.upload('on again.txt');
    expect(await callsOf('caller', onAgain, 1)).toEqual([{ step: 'read', outcome: 'ok' }]);
    await steps.turnOff('caller');
  });
});
