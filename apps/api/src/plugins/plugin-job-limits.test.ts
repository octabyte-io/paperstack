import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addChores,
  itemMomentsIn,
  jobCallsIn,
  listingCallsIn,
  openChoresGate,
  startSortRun,
} from '../testing/job-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, shortJobTimings, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';

// Each try of a plugin's job item, and of a run's listing step, keeps to a fixed time limit
// (ADR 0080): at the limit its `ctx.signal` fires, the try counts as failed and is tried again,
// its slot frees and a late result is ignored; code still running once the grace is over has its
// plugin's process restarted. Short timings here: an item 1.5 s, a listing step 3 s, 5 s grace (long
// enough that, on a busy machine, the next item still starts in a process that is in its grace).

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 30_000, interval: 50 });

const jobTimings = shortJobTimings({ itemLimitMs: 1500, listingLimitMs: 3000, stopGraceMs: 5000 });

describe('the time limits of a plugin’s job items', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addChores(folder);
    stack = await startPluginStack({ folder, workerLogger: workerLog, jobTimings });
    await steps.turnOn('chores', []);
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Run `runId`'s state, counts and problem, once it has ended. */
  const ended = (runId: string) =>
    waitUntil(async () => {
      const [found] = await stack.sql(
        'select state, item_count as "itemCount", done_count as "doneCount", failed_count as "failedCount", problem from plugin_job_runs where id = $1',
        [runId],
      );
      expect(found?.state).toMatch(/^(finished|finished_with_failures|failed|stopped)$/u);
      return found;
    });

  const began = (runId: string) =>
    itemMomentsIn(workerLog, 'began').filter((moment) => moment.run === runId);

  /** Chores' log lines, in the order the worker got them. */
  const lines = () => workerLog.from('plugin:chores').map(({ message }) => message);

  it('fires an item’s signal at its limit, tries it again at once and ignores its late result', async () => {
    const runId = await startSortRun(stack, { items: ['dawdler'] });

    expect(await ended(runId)).toEqual({
      state: 'finished',
      itemCount: 1,
      doneCount: 1,
      failedCount: 0,
      problem: null,
    });
    expect(itemMomentsIn(workerLog, 'signal')).toContainEqual({ item: 'dawdler', run: runId });
    const tries = began(runId);
    expect(tries.map(({ item }) => item)).toEqual(['dawdler', 'dawdler']);
    // Both in the same process: the late one stopped within the grace.
    expect(tries[1]?.pid).toBe(tries[0]?.pid);
    // The first try's late result came after the second try began, and counted for nothing.
    await waitUntil(() => {
      expect(jobCallsIn(workerLog).filter((call) => call.run.id === runId)).toHaveLength(2);
    });
    const ofRun = lines().filter((line) => line.includes(runId));
    const secondBegan = ofRun.findLastIndex((line) => line.startsWith('Began '));
    const lateRan = ofRun.findLastIndex((line) => line.startsWith('Ran '));
    expect(secondBegan).toBeLessThan(lateRan);
  });

  it('gives the listing step its own longer limit, failing the run once it runs past it every try', async () => {
    const inTime = await startSortRun(stack, { items: ['a'], listWaitMs: 2000 });
    const tooSlow = await startSortRun(stack, { items: ['a'], listWaitMs: 3500 });

    expect(await ended(inTime)).toMatchObject({ state: 'finished', doneCount: 1 });
    expect(await ended(tooSlow)).toMatchObject({
      state: 'failed',
      itemCount: 0,
      problem: 'The listing step failed: It took longer than 3 seconds.',
    });
    const listings = (runId: string) =>
      listingCallsIn(workerLog, 'sort').filter((call) => call === runId);
    expect(listings(inTime)).toHaveLength(1);
    expect(listings(tooSlow)).toHaveLength(5);
  });

  it('restarts the process of an item ignoring its signal after the grace, and tries again another item cut off in it', async () => {
    const stubborn = await startSortRun(stack, { items: ['stubborn'] });
    // Its first try timed out, the second finished, and its process is now in its grace.
    expect(await ended(stubborn)).toMatchObject({ state: 'finished', doneCount: 1 });
    const [stuck, again] = began(stubborn);
    expect(again?.pid).toBe(stuck?.pid);
    const held = await startSortRun(stack, { items: ['held'], gate: 'held' });

    await waitUntil(() => {
      expect(new Set(began(held).map(({ pid }) => pid)).size).toBe(2);
    });
    await openChoresGate(folder);
    expect(await ended(held)).toMatchObject({ state: 'finished', doneCount: 1 });
    // Cut off in the stubborn item's process, it was tried again in a new one.
    expect(began(held)[0]?.pid).toBe(stuck?.pid);
  });
});
