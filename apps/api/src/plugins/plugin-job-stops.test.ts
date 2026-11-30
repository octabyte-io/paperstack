import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addChores, itemMomentsIn, jobCallsIn, startSortRun } from '../testing/job-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  callPlugin,
  type PluginStack,
  postPlugin,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { PluginJobTimings } from './plugin-job-timings.js';

// Stopping a job run (ADR 0079's cut-off, shared with turning the plugin off): the run is stopped
// at once, the item in progress is cut off (its late result ignored), waiting retries are dropped,
// and the run says who stopped it.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 30_000, interval: 50 });

/** Waits `ms` milliseconds of real time. */
const pause = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

interface Run {
  id: string;
  state: string;
  itemCount: number;
  doneCount: number;
  failedCount: number;
  endedAt: string | null;
  stoppedWhy: string | null;
  stoppedBy: { id: string; name: string } | null;
}

// Each test waits on real job runs in a real worker, which can take a while on a busy machine.
describe('stopping a job run', { timeout: 90_000 }, () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  // A retry waits 1.5 s, long enough to stop the run while it waits.
  const jobTimings = Object.assign(new PluginJobTimings(), { firstRetryMs: 1500, mostItems: 10 });

  beforeAll(async () => {
    await addChores(folder);
    stack = await startPluginStack({ folder, workerLogger: workerLog, jobTimings });
    await steps.turnOn('chores', []);
  });

  afterAll(async () => {
    await stack.stop();
  });

  const run = async (command: string) => {
    const answer = await postPlugin(stack.url, stack.cookie, `chores/commands/${command}/run`);
    expect(answer.status).toBe(200);
    return String(answer.body.id);
  };

  const stop = (runId: string) => postPlugin(stack.url, stack.cookie, `chores/runs/${runId}/stop`);

  const runNow = async (runId: string) => {
    const { body } = await callPlugin(stack.url, stack.cookie, 'GET', 'chores/runs');
    const all = [...(body.liveRuns as Run[]), ...(body.pastRuns as Run[])];
    return all.find((each) => each.id === runId);
  };

  const itemsWorked = (runId: string) =>
    jobCallsIn(workerLog)
      .filter((call) => call.run.id === runId)
      .map((call) => call.item);

  it('cuts off the item in progress, ignores its late result and says who stopped it', async () => {
    const runId = await run('tidy-slowly');
    // Stop only once the slow item has begun: a run reads as running before its item starts.
    await waitUntil(() => {
      expect(itemMomentsIn(workerLog, 'began')).toContainEqual(
        expect.objectContaining({ item: 'slow', run: runId }),
      );
    });

    const stopped = await stop(runId);

    expect(stopped).toMatchObject({
      status: 200,
      body: {
        id: runId,
        state: 'stopped',
        stoppedWhy: 'person',
        stoppedBy: { id: stack.owner.userId, name: 'Ann Lee' },
      },
    });
    expect(stopped.body.endedAt).toEqual(expect.any(String));
    // The slow item ends a second after it started, and its result changes nothing.
    await waitUntil(() => {
      expect(itemsWorked(runId)).toEqual(['slow']);
    });
    await pause(300);
    expect(await runNow(runId)).toMatchObject({ state: 'stopped', doneCount: 0, failedCount: 0 });
    expect(await stack.sql('select item from plugin_job_items where run_id = $1', [runId])).toEqual(
      [],
    );
  });

  it('fires the signal of the item in progress at once, so the plugin’s code stops', async () => {
    const runId = await startSortRun(stack, { items: ['dawdler', 'b'] });
    await waitUntil(() => {
      expect(itemMomentsIn(workerLog, 'began')).toContainEqual(
        expect.objectContaining({ item: 'dawdler', run: runId }),
      );
    });

    expect((await stop(runId)).body).toMatchObject({ state: 'stopped' });

    // Well within the item's 30-second limit.
    await vi.waitFor(
      () => {
        expect(itemMomentsIn(workerLog, 'signal')).toContainEqual({ item: 'dawdler', run: runId });
      },
      { timeout: 5000, interval: 50 },
    );
    await pause(800);
    expect(itemsWorked(runId)).toEqual(['dawdler']);
    const { body } = await callPlugin(stack.url, stack.cookie, 'GET', `chores/runs/${runId}`);
    expect(body).toMatchObject({ state: 'stopped', doneCount: 0, failedCount: 0, failedItems: [] });
  });

  it('drops the retry waiting for an item, so no item of the run is tried again', async () => {
    const runId = await run('sort-mixed');
    await waitUntil(() => {
      expect(itemsWorked(runId)).toEqual(['a', 'broken']);
    });

    expect((await stop(runId)).body).toMatchObject({ state: 'stopped', doneCount: 1 });

    // Past the retry's wait, nothing more of the run was tried.
    await pause(2500);
    expect(itemsWorked(runId)).toEqual(['a', 'broken']);
    expect(await runNow(runId)).toMatchObject({ state: 'stopped', doneCount: 1, failedCount: 0 });
  });

  it('lists the stopped run among the past runs, and a new click starts a new run', async () => {
    const runId = await run('tidy-slowly');
    await stop(runId);

    const { body } = await callPlugin(stack.url, stack.cookie, 'GET', 'chores/runs');
    expect((body.liveRuns as Run[]).map((each) => each.id)).not.toContain(runId);
    expect((body.pastRuns as Run[])[0]).toMatchObject({ id: runId, state: 'stopped' });
    const again = await run('tidy-slowly');
    expect(again).not.toBe(runId);
  });
});
