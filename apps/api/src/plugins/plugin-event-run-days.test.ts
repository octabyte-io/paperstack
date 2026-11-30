import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { addStarter } from '../testing/job-starting-plugins.js';
import { stepsOn } from '../testing/plugin-event-steps.js';
import { callPlugin, type PluginStack, startPluginStack } from '../testing/plugin-stack.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';

// The plugin's page lists the runs its event handlers started grouped per job per day, judged in
// the viewer's time zone, so hundreds of tiny runs don't crowd out the rest.

describe('event-started runs grouped per job per day', () => {
  const folder = TestPluginsFolder.make();
  let stack: PluginStack;
  const steps = stepsOn(() => stack);
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    await addStarter(folder);
    stack = await startPluginStack({ folder });
    await steps.turnOn('starter');
    await vi.waitFor(
      async () => {
        const [row] = await stack.sql(
          `select count(*)::int as runs from plugin_job_runs where state in ('waiting', 'running')`,
        );
        expect(row?.runs).toBe(0);
      },
      { timeout: 20_000, interval: 50 },
    );
    await stack.sql(`delete from plugin_job_runs`);
    const ended = async (
      label: string,
      job: string,
      how: string,
      state: string,
      endedAt: string,
    ) => {
      const [row] = await stack.sql(
        `insert into plugin_job_runs (organization_id, installed_plugin_id, plugin_name, job, input, started_how, command, state, stopped_why, ended_at)
         select organization_id, id, name, $1, 'null'::jsonb, $2, $3, $4, $5, $6 from installed_plugins where name = 'starter'
         returning id`,
        [
          job,
          how,
          how === 'command' ? 'echo-now' : null,
          state,
          state === 'stopped' ? 'plugin_off' : null,
          endedAt,
        ],
      );
      ids[label] = String(row?.id);
    };
    await ended('late', 'echo', 'event', 'finished', '2026-10-24T23:30:00Z');
    await ended('early', 'echo', 'event', 'finished_with_failures', '2026-10-25T00:30:00Z');
    await ended('stopped', 'echo', 'event', 'stopped', '2026-10-25T09:00:00Z');
    await ended('nest', 'nest', 'event', 'failed', '2026-10-25T08:00:00Z');
    await ended('clicked', 'echo', 'command', 'finished', '2026-10-25T10:00:00Z');
  });

  afterAll(async () => {
    await stack.stop();
  });

  const listed = (query: string) =>
    callPlugin(stack.url, stack.cookie, 'GET', `starter/runs${query}`);

  it('groups them per job per day in the time zone asked for, counting each final state, the latest group first', async () => {
    const { status, body } = await listed('?tz=Europe/Berlin');

    expect(status).toBe(200);
    expect(body.eventRunDays).toEqual([
      expect.objectContaining({
        job: 'echo',
        jobLabel: 'Echo',
        day: '2026-10-25',
        runCount: 3,
        finishedCount: 1,
        finishedWithFailuresCount: 1,
        failedCount: 0,
        stoppedCount: 1,
        lastEndedAt: '2026-10-25T09:00:00.000Z',
        runs: [ids.stopped, ids.early, ids.late].map((id): unknown =>
          expect.objectContaining({ id, startedHow: 'event' }),
        ),
      }),
      expect.objectContaining({
        job: 'nest',
        day: '2026-10-25',
        runCount: 1,
        failedCount: 1,
        runs: [expect.objectContaining({ id: ids.nest })] as unknown,
      }),
    ]);
  });

  it('judges the days in UTC when no time zone is asked for', async () => {
    const { body } = await listed('');

    const days = body.eventRunDays as { job: string; day: string; runCount: number }[];
    expect(days.map(({ job, day, runCount }) => ({ job, day, runCount }))).toEqual([
      { job: 'echo', day: '2026-10-25', runCount: 2 },
      { job: 'nest', day: '2026-10-25', runCount: 1 },
      { job: 'echo', day: '2026-10-24', runCount: 1 },
    ]);
  });

  it('leaves event-started runs out of the past runs, which keep the others', async () => {
    const { body } = await listed('');

    expect(body.pastRuns).toEqual([expect.objectContaining({ id: ids.clicked })]);
  });

  it('refuses a time zone it doesn’t know', async () => {
    expect((await listed('?tz=Mars/Olympus')).status).toBe(400);
  });
});
