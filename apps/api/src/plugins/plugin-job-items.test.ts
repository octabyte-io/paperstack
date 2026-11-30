import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  addChores,
  jobCallsIn,
  listingCallsIn,
  refusedAddsIn,
  startSortRun,
} from '../testing/job-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  callPlugin,
  type PluginStack,
  postPlugin,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';

// A job's listing step splits a run into job items (ADR 0075), each tried on its own: 5 tries with
// waits doubling (short ones here), and a failed item never stops the others. The runs of one
// plugin take turns item by item (ADR 0080).

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 30_000, interval: 50 });

interface Run {
  id: string;
  command: string | null;
  state: string;
  itemCount: number;
  doneCount: number;
  failedCount: number;
  problem: string | null;
}

describe('job runs split into job items', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addChores(folder);
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    await steps.turnOn('chores', []);
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** Clicks `command`, and answers its run's id. */
  const run = async (command: string) => {
    const answer = await postPlugin(stack.url, stack.cookie, `chores/commands/${command}/run`);
    expect(answer.status).toBe(200);
    return String(answer.body.id);
  };

  const latestRun = async (command: string) => {
    const { body } = await callPlugin(stack.url, stack.cookie, 'GET', 'chores/runs');
    return (body.commandRuns as Run[]).find((each) => each.command === command);
  };

  /** The latest run of `command`, once it has ended. */
  const ended = (command: string) =>
    waitUntil(async () => {
      const found = await latestRun(command);
      expect(found?.state).toMatch(/^(finished|finished_with_failures|failed|stopped)$/u);
      return found as Run;
    });

  /** The items of run `runId` still kept, with their state and error. */
  const itemsKept = (runId: string) =>
    stack.sql(
      'select item, state, error from plugin_job_items where run_id = $1 order by position',
      [runId],
    );

  const itemsWorked = (runId: string) =>
    jobCallsIn(workerLog)
      .filter((call) => call.run.id === runId)
      .map((call) => call.item);

  it('works every listed item once, duplicates dropped, and ends finished with the right counts', async () => {
    const runId = await run('sort-all');

    expect(await ended('sort-all')).toMatchObject({
      id: runId,
      state: 'finished',
      itemCount: 3,
      doneCount: 3,
      failedCount: 0,
      problem: null,
    });
    expect(itemsWorked(runId)).toEqual(['a', 'b', 'c']);
    expect(listingCallsIn(workerLog, 'sort')).toEqual([runId]);
    expect(await itemsKept(runId)).toEqual([]);
  });

  it('tries an always-failing item 5 times and fails an ItemFailed one at once, while the rest finish', async () => {
    const runId = await run('sort-mixed');

    expect(await ended('sort-mixed')).toMatchObject({
      state: 'finished_with_failures',
      itemCount: 4,
      doneCount: 2,
      failedCount: 2,
    });
    const worked = itemsWorked(runId);
    expect(worked.filter((item) => item === 'broken')).toHaveLength(5);
    expect(worked.filter((item) => item === 'hopeless')).toHaveLength(1);
    expect(worked.filter((item) => item === 'b')).toHaveLength(1);
    const kept = await itemsKept(runId);
    expect(kept).toEqual([
      {
        item: 'broken',
        state: 'failed',
        error: expect.stringMatching(/^The item is broken\. x+$/u) as unknown,
      },
      { item: 'hopeless', state: 'failed', error: 'This one can’t be sorted.' },
    ]);
    expect(String(kept[0]?.error)).toHaveLength(500);
  });

  it('fails a run whose listing step fails after its 5 tries, with no item run', async () => {
    const runId = await run('muddle');

    expect(await ended('muddle')).toMatchObject({
      id: runId,
      state: 'failed',
      itemCount: 0,
      doneCount: 0,
      failedCount: 0,
      problem: 'The listing step failed: Could not list the documents.',
    });
    expect(listingCallsIn(workerLog, 'muddle')).toEqual([runId, runId, runId, runId, runId]);
    expect(itemsWorked(runId)).toEqual([]);
  });

  it('fails a run whose listing step gives more items than the cap (10 here), with no item run', async () => {
    const runId = await run('sort-lots');

    expect(await ended('sort-lots')).toMatchObject({
      state: 'failed',
      itemCount: 0,
      problem: 'Too many items (most is 10)',
    });
    expect(itemsWorked(runId)).toEqual([]);
    expect(await itemsKept(runId)).toEqual([]);
  });

  it('lets a small run started after a big one of the same plugin finish first', async () => {
    const bigId = await run('sort-big');
    await waitUntil(() => {
      expect(itemsWorked(bigId).length).toBeGreaterThan(0);
    });
    await run('sort-small');

    await ended('sort-small');
    const big = await latestRun('sort-big');
    expect(big?.state).toBe('running');
    expect(big?.doneCount).toBeLessThan(8);
    expect(await ended('sort-big')).toMatchObject({ state: 'finished', doneCount: 8 });
  });

  /** Run `runId` as saved, once it has ended. */
  const runEnded = (runId: string) =>
    waitUntil(async () => {
      const [found] = await stack.sql(
        'select state, item_count as "itemCount", done_count as "doneCount", failed_count as "failedCount" from plugin_job_runs where id = $1',
        [runId],
      );
      expect(found?.state).toMatch(/^(finished|finished_with_failures|failed|stopped)$/u);
      return found;
    });

  it('adds the items an item step adds right after it, dropping ids the run already has', async () => {
    const runId = await startSortRun(stack, {
      items: ['a', 'grow', 'b'],
      adds: ['grow-1', 'b', 'grow-2', 'grow-1'],
    });

    expect(await runEnded(runId)).toMatchObject({
      state: 'finished',
      itemCount: 5,
      doneCount: 5,
      failedCount: 0,
    });
    expect(itemsWorked(runId)).toEqual(['a', 'grow', 'grow-1', 'grow-2', 'b']);
  });

  it('refuses adding past the cap (10 here), an id that isn’t text, and adding from a listing step', async () => {
    const runId = await startSortRun(stack, { items: ['overflow'], addWhileListing: true });

    expect(await runEnded(runId)).toMatchObject({ state: 'finished', itemCount: 1 });
    expect(itemsWorked(runId)).toEqual(['overflow']);
    expect(refusedAddsIn(workerLog)).toEqual([
      'A listing step can’t add items: it returns them.',
      'Too many items (most is 10)',
      'ctx.items.add needs a list of item ids, each a string.',
    ]);
  });
});
