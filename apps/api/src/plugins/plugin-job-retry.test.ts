import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addChores, jobCallsIn } from '../testing/job-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  callPlugin,
  type PluginStack,
  postPlugin,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';

// "Try the failed ones again" (ADR 0075): a new run of the same job with only the failed items of
// a run that ended and its original input, while the old run stays exactly as it was.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 30_000, interval: 50 });

const endedStates = /^(finished|finished_with_failures|failed|stopped)$/u;

describe('trying a run’s failed items again', () => {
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

  /** Run `runId` as the api reads it, once it has ended. */
  const ended = (runId: string) =>
    waitUntil(async () => {
      const { status, body } = await callPlugin(
        stack.url,
        stack.cookie,
        'GET',
        `chores/runs/${runId}`,
      );
      expect(status).toBe(200);
      expect(body.state).toMatch(endedStates);
      return body;
    });

  const rowsOf = async (runId: string) => ({
    run: await stack.sql(
      `select state, item_count, done_count, failed_count, started_at, ended_at
       from plugin_job_runs where id = $1`,
      [runId],
    ),
    items: await stack.sql(
      'select item, position, state, error from plugin_job_items where run_id = $1 order by position',
      [runId],
    ),
  });

  it('makes a new run of only the failed items with the original input, leaving the old run as it was', async () => {
    const started = await postPlugin(stack.url, stack.cookie, 'chores/commands/sort-mixed/run');
    const oldId = String(started.body.id);
    expect(await ended(oldId)).toMatchObject({ state: 'finished_with_failures', failedCount: 2 });
    const before = await rowsOf(oldId);

    const retried = await postPlugin(stack.url, stack.cookie, `chores/runs/${oldId}/retry`);
    expect(retried).toMatchObject({
      status: 200,
      body: {
        job: 'sort',
        state: 'waiting',
        startedHow: 'retry',
        retryOf: oldId,
        command: null,
        startedBy: { id: stack.owner.userId, name: 'Ann Lee' },
        itemCount: 2,
      },
    });
    const newId = String(retried.body.id);

    expect(await ended(newId)).toMatchObject({
      state: 'finished_with_failures',
      itemCount: 2,
      doneCount: 0,
      failedCount: 2,
    });
    const calls = jobCallsIn(workerLog).filter((call) => call.run.id === newId);
    expect([...new Set(calls.map((call) => call.item))]).toEqual(['broken', 'hopeless']);
    for (const call of calls) {
      expect(call.input).toEqual({ items: ['a', 'broken', 'hopeless', 'b'] });
    }
    expect(await rowsOf(oldId)).toEqual(before);
  });
});
