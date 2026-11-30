import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import {
  addChores,
  gateCallsIn,
  jobCallsIn,
  openChoresGate,
  shutChoresGate,
  startSortRun,
} from '../testing/job-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  callPlugin,
  deletePlugin,
  type PluginStack,
  postPlugin,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';

// What the plugin lifecycle does to job runs (ADR 0079): turning a plugin off stops its runs at
// once and for good, a new version carries them on, a held-off plugin's runs wait untouched, and
// uninstalling deletes them.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 20_000, interval: 50 });

/** Waits `ms` milliseconds of real time. */
const pause = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const sixItems = ['item-1', 'item-2', 'item-3', 'item-4', 'item-5', 'item-6'];

describe('job runs through the plugin lifecycle', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    for (const name of ['chores', 'aloof', 'leaving', 'resting']) await addChores(folder, { name });
    await addChores(folder, {
      name: 'keyed',
      settings: [{ key: 'apiKey', type: 'secret', label: 'API key', required: true }],
    });
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    for (const name of ['chores', 'aloof', 'leaving', 'resting']) await steps.turnOn(name, []);
    await steps.post('keyed/install');
    await saveApiKey('sk-first');
    await steps.turnOn('keyed', []);
  });

  /** Saves Keyed's required API key. */
  const saveApiKey = async (apiKey: string) => {
    const saved = await callPlugin(stack.url, stack.cookie, 'PATCH', 'keyed/settings', {
      settings: { apiKey },
    });
    expect(saved.status).toBe(200);
  };

  afterEach(async () => {
    await shutChoresGate(folder);
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Clicks plugin `name`'s `command`, and answers its run's id. */
  const run = async (command: string, name = 'chores') => {
    const answer = await postPlugin(stack.url, stack.cookie, `${name}/commands/${command}/run`);
    expect(answer.status).toBe(200);
    return String(answer.body.id);
  };

  /** Saves a waiting run of plugin `name`'s `job`, as if the api couldn't queue it. */
  const savedRun = async (name: string, job = 'sort', input: unknown = { items: ['x', 'y'] }) => {
    const [row] = await stack.sql(
      `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how)
       select organization_id, id, name, $2, $3, 'event' from installed_plugins where name = $1
       returning id`,
      [name, job, JSON.stringify(input)],
    );
    return String(row?.id);
  };

  /** Run `runId`'s state, stop reason and counts. */
  const runNow = async (runId: string) => {
    const [row] = await stack.sql(
      'select state, stopped_why as "stoppedWhy", done_count as "doneCount", failed_count as "failedCount" from plugin_job_runs where id = $1',
      [runId],
    );
    return row;
  };

  /** The items of plugin `name`'s run `runId` that reached its code, oldest first. */
  const itemsWorked = (runId: string, name = 'chores') =>
    jobCallsIn(workerLog, name)
      .filter((call) => call.run.id === runId)
      .map((call) => call.item);

  /** The items of run `runId` that reached Chores' gate, oldest first. */
  const itemsAtGate = (runId: string) =>
    gateCallsIn(workerLog)
      .filter((call) => call.run === runId)
      .map((call) => call.item);

  /** The activities of the audit log's entries about plugin `name`, newest first. */
  const activitiesOf = async (name: string) =>
    (await readAuditLog(stack.url, stack.cookie))
      .filter(({ subject }) => subject.id === name)
      .map(({ activity }) => activity);

  it('stops every live run at once on turning off mid-item, and ignores the cut-off item’s late result', async () => {
    const gated = await run('sort-gated');
    await waitUntil(() => {
      expect(itemsAtGate(gated)).toEqual(['item-3']);
    });
    const waiting = await savedRun('chores');
    const before = await activitiesOf('chores');

    await steps.turnOff('chores');

    expect(await runNow(gated)).toEqual({
      state: 'stopped',
      stoppedWhy: 'plugin_off',
      doneCount: 2,
      failedCount: 0,
    });
    expect(await runNow(waiting)).toMatchObject({ state: 'stopped', stoppedWhy: 'plugin_off' });
    // The disable entry covers the stops: none of their own.
    expect(await activitiesOf('chores')).toEqual(['plugin.disabled', ...before]);
    // The cut-off item ends once the gate opens, and its result changes nothing.
    await openChoresGate(folder);
    await waitUntil(() => {
      expect(itemsWorked(gated)).toEqual(['item-1', 'item-2', 'item-3']);
    });
    await pause(500);
    expect(await runNow(gated)).toMatchObject({ state: 'stopped', doneCount: 2 });
    expect(itemsWorked(gated)).toEqual(['item-1', 'item-2', 'item-3']);
    expect(await stack.sql('select item from plugin_job_items where run_id = $1', [gated])).toEqual(
      [],
    );
  });

  it('leaves the stopped runs stopped on turning back on, even across a restart', async () => {
    const stopped = (await stack.sql("select id from plugin_job_runs where state = 'stopped'")).map(
      ({ id }) => String(id),
    );
    expect(stopped).toHaveLength(2);
    const worked = jobCallsIn(workerLog).length;

    await steps.turnOn('chores', []);
    stack = await stack.restart({ workerLogger: workerLog });
    const fresh = await run('sort-small');

    await waitUntil(async () => {
      expect(await runNow(fresh)).toMatchObject({ state: 'finished' });
    });
    for (const runId of stopped) {
      expect(await runNow(runId)).toMatchObject({ state: 'stopped', stoppedWhy: 'plugin_off' });
    }
    expect(
      jobCallsIn(workerLog)
        .slice(worked)
        .map((call) => call.run.id),
    ).toEqual([fresh]);
  });

  it('carries the live runs on under a new version, skipping done items, and stops those of a job it no longer lists', async () => {
    const gated = await run('sort-gated');
    await waitUntil(() => {
      expect(itemsAtGate(gated)).toEqual(['item-3']);
    });
    const dropped = await savedRun('chores', 'tidy', null);
    const before = await activitiesOf('chores');
    await addChores(folder, { version: '2.0.0', dropping: ['tidy'] });

    stack = await stack.restart({ workerLogger: workerLog });

    expect(await runNow(dropped)).toMatchObject({
      state: 'stopped',
      stoppedWhy: 'job_not_in_version',
    });
    await waitUntil(() => {
      expect(itemsAtGate(gated)).toEqual(['item-3', 'item-3']);
    });
    await openChoresGate(folder);
    await waitUntil(async () => {
      expect(await runNow(gated)).toMatchObject({ state: 'finished', doneCount: 6 });
    });
    expect(itemsWorked(gated)).toEqual(sixItems);
    expect(itemsWorked(dropped)).toEqual([]);
    // The version-change entry covers the stop: none of its own.
    expect(await activitiesOf('chores')).toEqual(['plugin.version_changed', ...before]);
  });

  it('leaves a held-off plugin’s runs waiting untouched, carries them on once it is back, and stops them on turning off meanwhile', async () => {
    const carried = await savedRun('aloof');
    await addChores(folder, { name: 'aloof', paperstack: '>=99' });
    stack = await stack.restart({ workerLogger: workerLog });

    await pause(1000);
    expect(await runNow(carried)).toMatchObject({ state: 'waiting', doneCount: 0 });
    expect(itemsWorked(carried, 'aloof')).toEqual([]);

    await addChores(folder, { name: 'aloof' });
    stack = await stack.restart({ workerLogger: workerLog });
    await waitUntil(async () => {
      expect(await runNow(carried)).toMatchObject({ state: 'finished', doneCount: 2 });
    });
    expect(itemsWorked(carried, 'aloof')).toEqual(['x', 'y']);

    const stopped = await savedRun('aloof');
    await addChores(folder, { name: 'aloof', paperstack: '>=99' });
    stack = await stack.restart({ workerLogger: workerLog });
    await steps.turnOff('aloof');
    expect(await runNow(stopped)).toMatchObject({ state: 'stopped', stoppedWhy: 'plugin_off' });
  });

  it('starts no job while the plugin is off, even one queued', async () => {
    await steps.turnOff('resting');
    const queued = await startSortRun(stack, { items: ['x'] }, 'resting');

    const refused = await postPlugin(stack.url, stack.cookie, 'resting/commands/sort-small/run');
    expect(refused).toMatchObject({ status: 409, body: { code: 'plugin_off' } });
    await pause(1000);
    expect(itemsWorked(queued, 'resting')).toEqual([]);
    expect(await runNow(queued)).toMatchObject({ state: 'waiting', doneCount: 0 });
  });

  it('deletes every run and failed item on uninstalling, so a reinstall starts with an empty job list', async () => {
    const mixed = await run('sort-mixed', 'leaving');
    await waitUntil(async () => {
      expect(await runNow(mixed)).toMatchObject({ state: 'finished_with_failures' });
    });
    await savedRun('leaving');
    await steps.turnOff('leaving');
    const ofLeaving =
      "select count(*)::int as runs, (select count(*)::int from plugin_job_items i join plugin_job_runs r on r.id = i.run_id where r.plugin_name = 'leaving') as items from plugin_job_runs where plugin_name = 'leaving'";
    expect(await stack.sql(ofLeaving)).toEqual([{ runs: 2, items: 2 }]);

    expect((await deletePlugin(stack.url, stack.cookie, 'leaving')).status).toBe(204);

    expect(await stack.sql(ofLeaving)).toEqual([{ runs: 0, items: 0 }]);
    await steps.turnOn('leaving', []);
    const { body } = await callPlugin(stack.url, stack.cookie, 'GET', 'leaving/runs');
    expect(body).toMatchObject({ commandRuns: [], liveRuns: [], pastRuns: [] });
  });

  it('leaves the runs of a plugin held off as "Needs settings" waiting, and carries them on once its settings are saved', async () => {
    // Its required API key can no longer be unlocked: a byte of its tag is spoiled.
    await stack.sql(
      `update plugin_secrets set value = overlay(value placing case when substr(value, length(value) - 4, 1) = 'A' then 'B' else 'A' end from length(value) - 4 for 1)
       where key = 'apiKey'`,
    );
    const held = await startSortRun(stack, { items: ['x', 'y'] }, 'keyed');

    await pause(1000);
    expect(await runNow(held)).toMatchObject({ state: 'waiting', doneCount: 0 });
    expect(itemsWorked(held, 'keyed')).toEqual([]);

    await saveApiKey('sk-second');

    await waitUntil(async () => {
      expect(await runNow(held)).toMatchObject({ state: 'finished', doneCount: 2 });
    });
    expect(itemsWorked(held, 'keyed')).toEqual(['x', 'y']);
  });
});
