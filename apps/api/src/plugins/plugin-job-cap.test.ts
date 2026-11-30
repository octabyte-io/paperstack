import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
import { addStarter, startsIn } from '../testing/job-starting-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import {
  type PluginStack,
  postPlugin,
  shortJobTimings,
  startPluginStack,
} from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { shortDeliveryTimings } from '../testing/stand-in-handlers.js';

// At most so many waiting or running runs per plugin per organization (ADR 0080), here a swapped
// cap of 2 (the shipped 1,000 is checked with the other timings): past it a plugin's own start
// throws "Too many runs waiting", failing its event handler so the event is tried again, and a
// command click is refused. A start matching a live run's key never counts.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 20_000, interval: 50 });

describe('the cap on a plugin’s live job runs', () => {
  const folder = TestPluginsFolder.make();
  const workerLog = new RecordingLogger();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);

  beforeAll(async () => {
    await addStarter(folder);
    stack = await startPluginStack({
      folder,
      workerLogger: workerLog,
      jobTimings: shortJobTimings({ mostLiveRuns: 2 }),
      // Long enough to free the runs between tries.
      deliveryTimings: shortDeliveryTimings({ firstRetryMs: 1000 }),
    });
    await steps.turnOn('starter');
    // Its turn-on run ends first, so only the runs below are live.
    await waitUntil(async () => {
      expect(await liveRuns()).toBe(0);
    });
  });

  beforeEach(async () => {
    await stack.sql(`delete from plugin_job_runs`);
  });

  afterAll(async () => {
    await stack.stop();
  });

  /** How many of Starter's runs are live. */
  const liveRuns = async () => {
    const [row] = await stack.sql(
      `select count(*)::int as runs from plugin_job_runs where state in ('waiting', 'running')`,
    );
    return Number(row?.runs);
  };

  /** Saves a waiting run of Starter's `echo` (never queued, so it stays live), with `key`. */
  const liveRun = async (key: string | null = null) => {
    const [row] = await stack.sql(
      `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, dedupe_key, started_how, command)
       select organization_id, id, name, 'echo', 'null'::jsonb, $1, $2, $3 from installed_plugins where name = 'starter'
       returning id`,
      [key, key === 'echo-now' ? 'command' : 'event', key === 'echo-now' ? key : null],
    );
    return String(row?.id);
  };

  /** Each start Starter made at `where`, oldest first. */
  const startsAt = (where: string) =>
    startsIn(workerLog)
      .filter((start) => start.where === where)
      .map((start) => start.outcome);

  it('fails a handler’s start past the cap, so the event is tried again and starts once runs ended', async () => {
    const full = [await liveRun(), await liveRun()];
    const documentId = await steps.upload('must.txt');

    await waitUntil(() => {
      expect(startsAt('must.txt')).toEqual([{ error: 'Too many runs waiting' }]);
    });
    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', documentId, 'plugin:starter')).toMatchObject({
        state: 'trying_again',
        lastError: 'Too many runs waiting',
        gaveUp: false,
      });
    });
    await stack.sql(
      `update plugin_job_runs set state = 'finished', ended_at = now() where id = any($1)`,
      [full],
    );

    await waitUntil(async () => {
      expect(await steps.lineOf('document.uploaded', documentId, 'plugin:starter')).toMatchObject({
        state: 'done',
      });
    });
    expect(startsAt('must.txt').at(-1)).toEqual({ runId: expect.any(String) as unknown });
  });

  it('refuses a command click past the cap with “Too many runs waiting”, writing nothing', async () => {
    await liveRun();
    await liveRun();
    const before = await readAuditLog(stack.url, stack.cookie, 'activity=plugin.command_run');

    const answer = await postPlugin(stack.url, stack.cookie, 'starter/commands/echo-now/run');

    expect(answer).toMatchObject({
      status: 409,
      body: { code: 'plugin_too_many_runs', detail: 'Too many runs waiting' },
    });
    expect(await liveRuns()).toBe(2);
    expect(await readAuditLog(stack.url, stack.cookie, 'activity=plugin.command_run')).toEqual(
      before,
    );
  });

  it('refuses a retry of failed items past the cap the same way, writing nothing', async () => {
    const [ended] = await stack.sql(
      `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how,
                                    state, item_count, failed_count, ended_at)
       select organization_id, id, name, 'echo', 'null'::jsonb, 'event', 'finished_with_failures', 1, 1, now()
       from installed_plugins where name = 'starter'
       returning id`,
    );
    const endedId = String(ended?.id);
    await stack.sql(
      `insert into plugin_job_items (run_id, item, position, state, error) values ($1, 'x', 0, 'failed', 'No.')`,
      [endedId],
    );
    await liveRun();
    await liveRun();
    const before = await readAuditLog(
      stack.url,
      stack.cookie,
      'activity=plugin.failed_items_retried',
    );

    const answer = await postPlugin(stack.url, stack.cookie, `starter/runs/${endedId}/retry`);

    expect(answer).toMatchObject({
      status: 409,
      body: { code: 'plugin_too_many_runs', detail: 'Too many runs waiting' },
    });
    expect(await liveRuns()).toBe(2);
    expect(
      await readAuditLog(stack.url, stack.cookie, 'activity=plugin.failed_items_retried'),
    ).toEqual(before);
  });

  it('never counts a start matching a live run’s key: it answers that run, at the cap too', async () => {
    const keyed = await liveRun('k9');
    await liveRun('echo-now');
    await steps.upload('keyed k9.txt');

    await waitUntil(() => {
      expect(startsAt('keyed k9.txt')).toEqual([{ runId: keyed }]);
    });
    const click = await postPlugin(stack.url, stack.cookie, 'starter/commands/echo-now/run');
    expect(click).toMatchObject({ status: 409, body: { code: 'plugin_command_running' } });
    expect(await liveRuns()).toBe(2);
  });
});
