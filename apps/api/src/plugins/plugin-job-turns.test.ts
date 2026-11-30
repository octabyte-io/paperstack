import { textFile } from '@paperstack/config/test-files';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RunningWorker } from '../start-worker.js';
import {
  addChores,
  itemMomentsIn,
  mostAtOnceIn,
  openChoresGate,
  startSortRun,
} from '../testing/job-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  type PluginStack,
  shortJobTimings,
  shortPluginTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startTestWorker, uploadAndLookAtThumbnail } from '../testing/test-worker.js';

// At most PLUGIN_JOB_CONCURRENCY items of one plugin run at once, across all workers, through the
// plugin's own queue (ADR 0080), so a busy plugin never holds up core work or another plugin, and
// the runs of one plugin take turns item by item.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 30_000, interval: 50 });

/** The ways into a running stack the tests below share. */
function onStack(stack: () => PluginStack, workerLog: RecordingLogger) {
  const stateOf = async (runId: string) => {
    const [row] = await stack().sql(
      'select state, done_count as "doneCount" from plugin_job_runs where id = $1',
      [runId],
    );
    return row as { state: string; doneCount: number };
  };

  /** Run `runId`'s state and done items, once it has ended. */
  const ended = (runId: string) =>
    waitUntil(async () => {
      const found = await stateOf(runId);
      expect(found.state).toMatch(/^(finished|finished_with_failures|failed|stopped)$/u);
      return found;
    });

  /** Starts three runs of four quarter-second items each, and answers their ids once all ended. */
  const threeBusyRuns = async (name = 'chores') => {
    const runs: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      runs.push(await startSortRun(stack(), { count: 4, waitMs: 250 }, name));
    }
    for (const runId of runs) expect(await ended(runId)).toMatchObject({ state: 'finished' });
    return runs;
  };

  /**
   * Starts a big run (8 quarter-second items) of plugin `big`, then a one-item run of plugin
   * `small`, and checks the small one finishes while the big one still runs.
   */
  const smallBeforeBig = async (big: string, small: string) => {
    const bigId = await startSortRun(stack(), { count: 8, waitMs: 250 }, big);
    await waitUntil(() => {
      expect(itemMomentsIn(workerLog, 'began', big).map(({ run }) => run)).toContain(bigId);
    });
    const smallId = await startSortRun(stack(), { items: ['tiny'] }, small);

    expect(await ended(smallId)).toMatchObject({ state: 'finished', doneCount: 1 });
    const bigNow = await stateOf(bigId);
    expect(bigNow.state).toBe('running');
    expect(bigNow.doneCount).toBeLessThan(8);
    expect(await ended(bigId)).toMatchObject({ state: 'finished', doneCount: 8 });
  };

  return { ended, threeBusyRuns, smallBeforeBig };
}

describe('plugin job items at the default PLUGIN_JOB_CONCURRENCY, on two workers', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  let second: RunningWorker;
  const steps = stepsOn(() => stack);
  const { ended, threeBusyRuns } = onStack(() => stack, workerLog);

  beforeAll(async () => {
    await addChores(folder);
    stack = await startPluginStack({ folder, workerLogger: workerLog });
    second = await startTestWorker({
      databaseUrl: stack.databaseUrl,
      storageFolder: stack.storageFolder,
      queuePrefix: stack.queuePrefix,
      logger: workerLog,
      pluginTimings: shortPluginTimings(),
      jobTimings: shortJobTimings(),
      env: { PLUGINS_PATH: folder.path, API_INTERNAL_URL: stack.url },
    });
    await steps.turnOn('chores', []);
  });

  afterAll(async () => {
    await second.close();
    await stack.stop();
  });

  it('never runs more than 2 items of one plugin at once, across both workers', async () => {
    const runs = await threeBusyRuns();

    expect(mostAtOnceIn(workerLog, runs)).toBe(2);
  });

  it('makes a fresh upload’s thumbnail and file text in normal time while the plugin’s items hold every slot', async () => {
    const held = [
      await startSortRun(stack, { items: ['held'], gate: 'held' }),
      await startSortRun(stack, { items: ['held'], gate: 'held' }),
    ];
    await waitUntil(() => {
      const began = itemMomentsIn(workerLog, 'began').map(({ run }) => run);
      for (const runId of held) expect(began).toContain(runId);
    });

    const startedAt = Date.now();
    const look = await uploadAndLookAtThumbnail(stack, 'notes.txt', textFile('txt'), 'text/plain');
    expect(look.format).toBe('webp');
    await waitUntil(async () => {
      expect(await stack.sql('select body from document_version_texts')).toHaveLength(1);
    });
    expect(Date.now() - startedAt).toBeLessThan(10_000);
    for (const runId of held)
      expect(
        (await stack.sql('select state from plugin_job_runs where id = $1', [runId]))[0],
      ).toEqual({ state: 'running' });

    await openChoresGate(folder);
    for (const runId of held) expect(await ended(runId)).toMatchObject({ state: 'finished' });
  });
});

describe('plugin job items at PLUGIN_JOB_CONCURRENCY 1', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  const { ended, threeBusyRuns, smallBeforeBig } = onStack(() => stack, workerLog);

  beforeAll(async () => {
    await addChores(folder);
    await addChores(folder, { name: 'errands' });
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      workerEnv: { PLUGIN_JOB_CONCURRENCY: '1' },
    });
    await steps.turnOn('chores', []);
    await steps.turnOn('errands', []);
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('runs one item of a plugin at a time', async () => {
    const runs = await threeBusyRuns();

    expect(mostAtOnceIn(workerLog, runs)).toBe(1);
  });

  it('still lets a small run started after a big one of the same plugin finish first', async () => {
    await smallBeforeBig('chores', 'chores');
  });

  it('lets another plugin’s small run finish while one plugin’s big run goes on', async () => {
    await smallBeforeBig('chores', 'errands');
  });

  it('fires an item’s signal as the worker shuts down, and tries it again after', async () => {
    const runId = await startSortRun(stack, { items: ['dawdler'] });
    await waitUntil(() => {
      expect(itemMomentsIn(workerLog, 'began').map(({ run }) => run)).toContain(runId);
    });

    stack = await stack.restart({ workerLogger: workerLog });

    expect(itemMomentsIn(workerLog, 'signal')).toContainEqual({ item: 'dawdler', run: runId });
    expect(await ended(runId)).toMatchObject({ state: 'finished', doneCount: 1 });
  });
});
