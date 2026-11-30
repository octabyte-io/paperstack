import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addChores,
  gateCallsIn,
  jobCallsIn,
  openChoresGate,
  shutChoresGate,
} from '../testing/job-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, postPlugin, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startValkeyGate, type ValkeyGate } from '../testing/valkey-gate.js';

// PostgreSQL holds every job run and its items (ADR 0075), so a deploy or a queue blip loses no
// work: a new worker puts the live runs back on their plugins' queues, and a run carries on once
// Valkey is back, skipping its finished items and trying the cut-off one again.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 20_000, interval: 50 });

const sixItems = ['item-1', 'item-2', 'item-3', 'item-4', 'item-5', 'item-6'];

/** The ways into a running stack the tests below share. */
function onStack(stack: () => PluginStack, workerLog: RecordingLogger) {
  /** Clicks Chores' `command`, and answers its run's id. */
  const run = async (command: string) => {
    const answer = await postPlugin(stack().url, stack().cookie, `chores/commands/${command}/run`);
    expect(answer.status).toBe(200);
    return String(answer.body.id);
  };

  /** Run `runId`'s state and counts, once it has ended. */
  const ended = (runId: string) =>
    waitUntil(async () => {
      const [found] = await stack().sql(
        'select state, item_count as "itemCount", done_count as "doneCount", failed_count as "failedCount" from plugin_job_runs where id = $1',
        [runId],
      );
      expect(found?.state).toMatch(/^(finished|finished_with_failures|failed|stopped)$/u);
      return found;
    });

  /** The items of run `runId` that reached Chores' code and were worked, oldest first. */
  const itemsWorked = (runId: string) =>
    jobCallsIn(workerLog)
      .filter((call) => call.run.id === runId)
      .map((call) => call.item);

  /** The items of run `runId` that reached Chores' gate, oldest first. */
  const itemsAtGate = (runId: string) =>
    gateCallsIn(workerLog)
      .filter((call) => call.run === runId)
      .map((call) => call.item);

  return { run, ended, itemsWorked, itemsAtGate };
}

describe('job runs after a worker restart', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  const { run, ended, itemsWorked, itemsAtGate } = onStack(() => stack, workerLog);

  beforeAll(async () => {
    await addChores(folder);
    await addChores(folder, { name: 'resting' });
    await addChores(folder, { name: 'aloof' });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    for (const name of ['chores', 'resting', 'aloof']) await steps.turnOn(name, []);
    await steps.turnOff('resting');
  });

  afterEach(async () => {
    await shutChoresGate(folder);
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Saves a waiting run of plugin `name`'s `sort` job, as if the api couldn't queue it. */
  const savedRun = async (name: string) => {
    const [row] = await stack.sql(
      `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how)
       select organization_id, id, name, 'sort', '{"items": ["x", "y"]}', 'event' from installed_plugins where name = $1
       returning id`,
      [name],
    );
    return String(row?.id);
  };

  const stateOf = async (runId: string) => {
    const [row] = await stack.sql('select state from plugin_job_runs where id = $1', [runId]);
    return row?.state;
  };

  it('works on after a restart, skipping the finished items and trying the cut-off one again', async () => {
    const runId = await run('sort-gated');
    await waitUntil(() => {
      expect(itemsAtGate(runId)).toEqual(['item-3']);
    });

    stack = await stack.restart({ workerLogger: workerLog });
    await waitUntil(() => {
      expect(itemsAtGate(runId)).toEqual(['item-3', 'item-3']);
    });
    await openChoresGate(folder);

    expect(await ended(runId)).toEqual({
      state: 'finished',
      itemCount: 6,
      doneCount: 6,
      failedCount: 0,
    });
    expect(itemsWorked(runId)).toEqual(sixItems);
  });

  it('puts back on their queues only the live runs of plugins that are on and not held off', async () => {
    const waiting = await savedRun('chores');
    const ofOff = await savedRun('resting');
    const ofHeldOff = await savedRun('aloof');
    await addChores(folder, { name: 'aloof', paperstack: '>=99' });

    stack = await stack.restart({ workerLogger: workerLog });

    expect(await ended(waiting)).toMatchObject({ state: 'finished', doneCount: 2 });
    expect(await stateOf(ofOff)).toBe('waiting');
    expect(await stateOf(ofHeldOff)).toBe('waiting');
    const putBack = workerLog
      .from('Plugins')
      .map(({ message }) => message)
      .filter((message) => message.includes('back on its queue'));
    expect(putBack.some((message) => message.includes('plugin chores'))).toBe(true);
    expect(putBack.filter((message) => /plugin (resting|aloof)\b/u.test(message))).toEqual([]);
  });
});

describe('job runs through a Valkey outage', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let valkey: ValkeyGate;
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  const { run, ended, itemsWorked, itemsAtGate } = onStack(() => stack, workerLog);

  beforeAll(async () => {
    await addChores(folder);
    valkey = await startValkeyGate();
    valkey.open();
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      workerEnv: { REDIS_URL: valkey.url },
    });
    await steps.turnOn('chores', []);
  });

  afterAll(async () => {
    valkey.open();
    await stack.stop();
    await valkey.stop();
  });

  it('carries on and finishes once Valkey is back', async () => {
    const runId = await run('sort-gated');
    await waitUntil(() => {
      expect(itemsAtGate(runId)).toEqual(['item-3']);
    });

    valkey.shut();
    await openChoresGate(folder);
    await waitUntil(() => {
      expect(itemsWorked(runId)).toContain('item-3');
    });
    // Long enough for the worker to find it can't queue the next item.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(itemsWorked(runId)).toEqual(['item-1', 'item-2', 'item-3']);
    valkey.open();

    expect(await ended(runId)).toEqual({
      state: 'finished',
      itemCount: 6,
      doneCount: 6,
      failedCount: 0,
    });
    expect(itemsWorked(runId)).toEqual(sixItems);
  });
});
