import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addStarter, echoesIn, startsIn } from '../testing/job-starting-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';

// A plugin starts its own jobs with `ctx.jobs.start` (ADR 0075): from an event handler and from
// `onEnable`, never from `onInstall`, `onDisable` or inside a job, with plain JSON input of at most
// 64 KB, a dedupe key answering the run already live.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 20_000, interval: 50 });

describe('a plugin starting its own jobs', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addStarter(folder);
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 50 }),
    });
    await steps.turnOn('starter');
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** How Starter's start made at `where` went, once it logged it. */
  const startAt = (where: string) =>
    waitUntil(() => {
      const found = startsIn(workerLog).filter((start) => start.where === where);
      expect(found).not.toEqual([]);
      return found.at(-1)?.outcome as { runId?: string; error?: string };
    });

  /** Run `id` as saved, once it has ended. */
  const endedRun = (id: string) =>
    waitUntil(async () => {
      const [run] = await stack.sql(
        `select started_how, started_by, command, state, input from plugin_job_runs where id = $1`,
        [id],
      );
      expect(run?.state).toMatch(/^(finished|finished_with_failures|failed|stopped)$/u);
      return run;
    });

  it('refuses a start from onInstall, saying where starts work', async () => {
    expect(await startAt('onInstall')).toEqual({
      error:
        'ctx.jobs.start can’t be used in onInstall: a plugin starts its jobs from an event handler or onEnable.',
    });
  });

  it('starts a run from onEnable, saved as started by turning the plugin on, and runs it once the plugin is on', async () => {
    const { runId } = await startAt('onEnable');

    expect(await endedRun(String(runId))).toEqual({
      started_how: 'turn_on',
      started_by: null,
      command: null,
      state: 'finished',
      input: { from: 'onEnable' },
    });
    expect(echoesIn(workerLog)).toContainEqual({ input: { from: 'onEnable' }, run: runId });
  });

  it('starts a run from an event handler, answering its id at once, saved as started by an event', async () => {
    const documentId = await steps.upload('Hello.txt');

    const { runId } = await startAt('Hello.txt');

    expect(await endedRun(String(runId))).toEqual({
      started_how: 'event',
      started_by: null,
      command: null,
      state: 'finished',
      input: { documentId },
    });
    await waitUntil(() => {
      expect(echoesIn(workerLog)).toContainEqual({ input: { documentId }, run: runId });
    });
  });

  it('refuses an input over 64 KB, and one that isn’t plain JSON, saving no run', async () => {
    const before = await stack.sql(`select count(*)::int as runs from plugin_job_runs`);
    await steps.upload('big.txt');
    await steps.upload('odd.txt');

    expect(await startAt('big.txt')).toEqual({
      error: 'The job’s input is over 64 KB; pass ids, not whole documents.',
    });
    expect(await startAt('odd.txt')).toEqual({
      error:
        'The job’s input must be plain JSON (text, numbers, true or false, null, lists and plain objects); input.when isn’t.',
    });
    expect(await stack.sql(`select count(*)::int as runs from plugin_job_runs`)).toEqual(before);
  });

  it('refuses a start from inside a job', async () => {
    await steps.upload('nest.txt');
    const { runId } = await startAt('nest.txt');
    await endedRun(String(runId));

    expect(await startAt('nest')).toEqual({ error: 'A job can’t start a job.' });
  });

  it('answers the run already live for a start with its dedupe key, and makes a new run once it ended', async () => {
    const [live] = await stack.sql(
      `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, dedupe_key, started_how)
       select organization_id, id, name, 'echo', 'null'::jsonb, 'k1', 'event' from installed_plugins where name = 'starter'
       returning id`,
    );
    await steps.upload('keyed k1.txt');

    expect(await startAt('keyed k1.txt')).toEqual({ runId: live?.id });

    await stack.sql(
      `update plugin_job_runs set state = 'finished', ended_at = now() where id = $1`,
      [live?.id],
    );
    const later = await steps.upload('keyed k1.txt');
    const fresh = await waitUntil(() => {
      const found = startsIn(workerLog).filter((start) => start.where === 'keyed k1.txt');
      expect(found).toHaveLength(2);
      return found[1]?.outcome as { runId: string };
    });
    expect(fresh.runId).not.toBe(live?.id);
    expect(await endedRun(fresh.runId)).toMatchObject({
      state: 'finished',
      input: { documentId: later },
    });
  });

  it('refuses a start from onDisable', async () => {
    await steps.turnOff('starter');

    expect(await startAt('onDisable')).toEqual({
      error:
        'ctx.jobs.start can’t be used in onDisable: a plugin starts its jobs from an event handler or onEnable.',
    });
  });
});
