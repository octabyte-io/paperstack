import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAuditLog } from '../testing/audit.js';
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

// Plugin commands start job runs (ADR 0075, ADR 0080): the Owner or an Admin clicks a command, a
// run of its job is saved, and the worker runs its one item in the plugin's own process.

const waitUntil = <T>(check: () => T | Promise<T>) =>
  vi.waitFor(check, { timeout: 20_000, interval: 50 });

interface Run {
  id: string;
  job: string;
  command: string | null;
  state: string;
  itemCount: number;
  doneCount: number;
  failedCount: number;
  problem: string | null;
}

describe('running a plugin command', () => {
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

  const run = (command: string) =>
    postPlugin(stack.url, stack.cookie, `chores/commands/${command}/run`);

  /** Each command's latest run, as the plugin's page reads them. */
  const latestRuns = async () => {
    const { body } = await callPlugin(stack.url, stack.cookie, 'GET', 'chores/runs');
    return body.commandRuns as Run[];
  };

  /** The latest run of `command`, once it has ended. */
  const ended = (command: string) =>
    waitUntil(async () => {
      const found = (await latestRuns()).find((each) => each.command === command);
      expect(found?.state).toMatch(/^(finished|finished_with_failures|failed|stopped)$/u);
      return found as Run;
    });

  it('makes one run that ends finished, its one item handed the command’s input and who clicked', async () => {
    const answer = await run('tidy-up');

    expect(answer).toMatchObject({
      status: 200,
      body: { job: 'tidy', command: 'tidy-up', state: 'waiting', startedHow: 'command' },
    });
    const runId = String(answer.body.id);
    expect(await ended('tidy-up')).toMatchObject({
      id: runId,
      state: 'finished',
      itemCount: 1,
      doneCount: 1,
      failedCount: 0,
      problem: null,
    });
    await waitUntil(() => {
      expect(jobCallsIn(workerLog)).toEqual([
        {
          job: 'tidy',
          item: 'tidy',
          input: { depth: 2 },
          run: { id: runId, job: 'tidy', startedBy: { id: stack.owner.userId, name: 'Ann Lee' } },
          keys: [
            'api',
            'db',
            'items',
            'jobs',
            'log',
            'organization',
            'plugin',
            'run',
            'settings',
            'signal',
          ],
        },
      ]);
    });
  });

  it('records exactly one plugin.command_run entry for the click, with the command’s key and label', async () => {
    const entries = await readAuditLog(stack.url, stack.cookie, 'activity=plugin.command_run');

    expect(entries).toEqual([
      expect.objectContaining({
        doer: expect.objectContaining({ kind: 'person', userId: stack.owner.userId }) as unknown,
        subject: { kind: 'plugin', id: 'chores', name: 'Chores' },
        details: { command: 'tidy-up', label: 'Tidy up' },
      }),
    ]);
  });

  it('fails the run of a job with no code, while the plugin’s other jobs still run', async () => {
    expect((await run('forget')).status).toBe(200);

    expect(await ended('forget')).toMatchObject({
      state: 'failed',
      itemCount: 0,
      problem: 'The plugin has no code for this job.',
    });
    const again = await run('tidy-up');
    expect(again.status).toBe(200);
    expect(await ended('tidy-up')).toMatchObject({ id: again.body.id, state: 'finished' });
  });

  it('refuses a second click while the command’s run is waiting or running, writing nothing', async () => {
    const before = await readAuditLog(stack.url, stack.cookie, 'activity=plugin.command_run');
    const first = await run('tidy-slowly');
    const second = await run('tidy-slowly');

    expect(first.status).toBe(200);
    expect(second).toMatchObject({
      status: 409,
      body: { code: 'plugin_command_running', detail: 'Tidy slowly is running already.' },
    });
    const after = await readAuditLog(stack.url, stack.cookie, 'activity=plugin.command_run');
    expect(after).toHaveLength(before.length + 1);
    expect(await ended('tidy-slowly')).toMatchObject({ id: first.body.id, state: 'finished' });
  });

  it('refuses a command the plugin doesn’t have', async () => {
    expect(await run('dust')).toMatchObject({
      status: 404,
      body: { code: 'plugin_command_not_found' },
    });
  });
});
