// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { PluginEventRunDay, PluginJobRun } from '@/plugin-commands';
import type { Plugin } from '@/plugin-list';
import { PluginPageOn } from '@/testing/plugin-page-on';

/** The calls the fake api got, and its answers: each address's list, the last one kept. */
const api = vi.hoisted(() => ({
  calls: [] as string[],
  answers: new Map<string, { status: number; body: unknown }[]>(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined, replace: () => undefined }),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const call = `${request.method} ${new URL(request.url).pathname}`;
        api.calls.push(call);
        const queued = api.answers.get(call) ?? [];
        const answer = (queued.length > 1 ? queued.shift() : queued[0]) ?? {
          status: 500,
          body: {},
        };
        return Promise.resolve(Response.json(answer.body, { status: answer.status }));
      },
    }),
}));

const listRuns = 'GET /api/v1/plugins/chores/runs';
const liveId = '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91';
const stopLive = `POST /api/v1/plugins/chores/runs/${liveId}/stop`;

// Counted from one moment, so runs made apart by a busy machine still tie and keep their order.
const testStart = Date.now();
const hoursAgo = (hours: number) => new Date(testStart - hours * 3_600_000).toISOString();

const omar = { id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c92', name: 'Omar Ali', deactivated: false };

const runOf = (fields: Partial<PluginJobRun> = {}): PluginJobRun => ({
  id: liveId,
  job: 'sort',
  jobLabel: 'Sort',
  state: 'running',
  startedHow: 'command',
  command: 'sort-all',
  startedBy: null,
  itemCount: 500,
  doneCount: 308,
  failedCount: 4,
  problem: null,
  retryOf: null,
  stoppedWhy: null,
  stoppedBy: null,
  createdAt: hoursAgo(2),
  startedAt: hoursAgo(2),
  endedAt: null,
  ...fields,
});

const past = (id: string, fields: Partial<PluginJobRun>) =>
  runOf({ id: `0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c${id}`, endedAt: hoursAgo(3), ...fields });

const chores: Plugin = {
  name: 'chores',
  displayName: 'Chores',
  description: null,
  version: '1.0.0',
  paperstack: '*',
  scopes: [],
  events: [],
  commands: [{ key: 'sort-all', label: 'Sort all', description: 'Sorts.', confirm: null }],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'no',
  settingsSection: null,
  adds: [],
  state: 'enabled',
  runs: true,
  installed: {
    version: '1.0.0',
    enabled: true,
    installedAt: '2026-10-12T09:00:00.000Z',
    installedBy: { ...omar, name: 'Sara Lind' },
    switchedAt: null,
    missingSettings: [],
    switchedBy: null,
    approvedScopes: [],
    approvedAt: null,
    approvedBy: null,
  },
  problems: [],
};

const answer = (call: string, ...bodies: unknown[]) => {
  api.answers.set(
    call,
    bodies.map((body) => ({ status: 200, body })),
  );
};

const runs = (fields: {
  liveRuns?: PluginJobRun[];
  pastRuns?: PluginJobRun[];
  eventRunDays?: PluginEventRunDay[];
}) => ({
  commandRuns: [],
  liveRuns: [],
  pastRuns: [],
  eventRunDays: [],
  ...fields,
});

/** The viewer's day `days` before today, as `YYYY-MM-DD`. */
const dayBefore = (days: number) => {
  const at = new Date(Date.now() - days * 86_400_000);
  const two = (part: number) => String(part).padStart(2, '0');
  return `${String(at.getFullYear())}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
};

/** A day of `count` event-started runs of Sort, all finished, its first `shown` listed. */
const eventDay = (
  day: string,
  count: number,
  fields: Partial<PluginEventRunDay> = {},
  shown = count,
): PluginEventRunDay => ({
  job: 'sort',
  jobLabel: 'Tag new documents',
  day,
  runCount: count,
  finishedCount: count,
  finishedWithFailuresCount: 0,
  failedCount: 0,
  stoppedCount: 0,
  lastEndedAt: hoursAgo(1),
  runs: Array.from({ length: shown }, (_, index) =>
    past(String(20 + index), {
      startedHow: 'event',
      command: null,
      state: 'finished',
      ...{ itemCount: 1, doneCount: 1, failedCount: 0 },
    }),
  ),
  ...fields,
});

const jobs = () => screen.getByRole('region', { name: 'Jobs' });

beforeEach(() => {
  api.calls = [];
  api.answers.clear();
  answer(listRuns, runs({}));
});

afterEach(cleanup);

describe('the Jobs section of a plugin’s page', () => {
  it('shows a card per live run with its job, its counts and a progress bar', async () => {
    answer(
      listRuns,
      runs({
        liveRuns: [
          runOf(),
          runOf({
            id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c99',
            state: 'waiting',
            ...{ itemCount: 0, doneCount: 0, failedCount: 0 },
          }),
        ],
      }),
    );
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    expect(await screen.findByText('308 of 500 done · 4 failed')).toBeDefined();
    expect(within(jobs()).getByText('Waiting to start')).toBeDefined();
    const [bar] = within(jobs()).getAllByRole('progressbar', { name: 'Sort' });
    expect(bar?.getAttribute('aria-valuenow')).toBe('62');
    expect(within(jobs()).getAllByRole('button', { name: 'Stop' })).toHaveLength(2);
  });

  it('stops a run only after “are you sure?”, saying finished documents stay finished', async () => {
    const stopped = runOf({
      state: 'stopped',
      stoppedWhy: 'person',
      stoppedBy: omar,
      endedAt: hoursAgo(0),
    });
    answer(listRuns, runs({ liveRuns: [runOf()] }));
    answer(stopLive, stopped);
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    await userEvent.click(await within(jobs()).findByRole('button', { name: 'Stop' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Stop this run of Sort?' });
    expect(dialog.textContent).toContain('Items it finished stay finished');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep running' }));
    expect(api.calls).not.toContain(stopLive);

    await userEvent.click(within(jobs()).getByRole('button', { name: 'Stop' }));
    // Read again once no run is live.
    answer(listRuns, runs({ pastRuns: [stopped] }));
    await userEvent.click(screen.getByRole('button', { name: 'Stop run' }));

    await waitFor(() => {
      expect(api.calls).toContain(stopLive);
    });
    expect(await within(jobs()).findByText('Stopped by Omar Ali')).toBeDefined();
    expect(within(jobs()).queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('shows why a Stop was refused', async () => {
    answer(listRuns, runs({ liveRuns: [runOf()] }));
    api.answers.set(stopLive, [
      {
        status: 409,
        body: {
          type: 'about:blank',
          title: 'Conflict',
          status: 409,
          code: 'plugin_job_run_ended',
          detail: 'This run of Sort has ended already.',
        },
      },
    ]);
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    await userEvent.click(await within(jobs()).findByRole('button', { name: 'Stop' }));
    await userEvent.click(screen.getByRole('button', { name: 'Stop run' }));

    expect((await within(jobs()).findByRole('alert')).textContent).toBe(
      'This run of Sort has ended already.',
    );
  });

  it('lists past runs with how each started, its state, counts, when, and why it stopped', async () => {
    answer(
      listRuns,
      runs({
        pastRuns: [
          past('01', { state: 'stopped', stoppedWhy: 'person', stoppedBy: omar }),
          past('02', {
            state: 'stopped',
            stoppedWhy: 'plugin_off',
            startedHow: 'event',
            command: null,
          }),
          past('03', {
            state: 'stopped',
            stoppedWhy: 'job_not_in_version',
            startedHow: 'turn_on',
            command: null,
          }),
          past('04', { state: 'finished', itemCount: 3, doneCount: 3, failedCount: 0 }),
          past('05', {
            state: 'finished_with_failures',
            itemCount: 10,
            doneCount: 4,
            failedCount: 6,
          }),
          past('06', {
            state: 'failed',
            ...{ itemCount: 0, doneCount: 0, failedCount: 0 },
            problem: 'The listing step failed: Could not list the documents.',
          }),
          past('07', {
            state: 'finished',
            startedHow: 'list_action',
            command: null,
            ...{ itemCount: 2, doneCount: 2, failedCount: 0 },
          }),
        ],
      }),
    );
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    const table = await within(jobs()).findByRole('table', { name: 'Past runs' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      'SortCommand Sort allStoppedStopped by Omar Ali308 of 500 done · 4 failed3 hours ago',
      'SortEventStoppedPlugin turned off308 of 500 done · 4 failed3 hours ago',
      'SortTurn-onStoppedJob not in this version308 of 500 done · 4 failed3 hours ago',
      'SortCommand Sort allFinished3 of 3 done3 hours ago',
      'SortCommand Sort allFinished with failures4 of 10 done · 6 failed3 hours ago',
      'SortCommand Sort allFailedThe listing step failed: Could not list the documents.0 of 0 done3 hours ago',
      'SortList actionFinished2 of 2 done3 hours ago',
    ]);
    expect(within(jobs()).queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('groups the runs events started per job per day into one line that opens into its runs', async () => {
    answer(
      listRuns,
      runs({
        pastRuns: [past('01', { state: 'finished', endedAt: hoursAgo(0.5) })],
        eventRunDays: [
          eventDay(dayBefore(0), 38, {}, 2),
          eventDay(dayBefore(1), 5, {
            finishedCount: 2,
            finishedWithFailuresCount: 1,
            failedCount: 1,
            stoppedCount: 1,
            lastEndedAt: hoursAgo(30),
          }),
        ],
      }),
    );
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    const table = await within(jobs()).findByRole('table', { name: 'Past runs' });
    const rows = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent);
    expect(rows()).toEqual([
      'SortCommand Sort allFinished308 of 500 done · 4 failed30 minutes ago',
      'Tag new documents: 38 today, all fine',
      'Tag new documents: 5 yesterday, 1 with failures, 1 failed, 1 stopped',
    ]);

    const today = within(table).getByRole('button', {
      name: 'Tag new documents: 38 today, all fine',
    });
    expect(today.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(today);

    expect(today.getAttribute('aria-expanded')).toBe('true');
    expect(rows()).toEqual([
      'SortCommand Sort allFinished308 of 500 done · 4 failed30 minutes ago',
      'Tag new documents: 38 today, all fine',
      'SortEventFinished1 of 1 done3 hours ago',
      'SortEventFinished1 of 1 done3 hours ago',
      'Showing the latest 2 of 38.',
      'Tag new documents: 5 yesterday, 1 with failures, 1 failed, 1 stopped',
    ]);
    await userEvent.click(today);
    expect(rows()).toHaveLength(3);
  });

  it('says so when the plugin has no runs yet', async () => {
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    expect(await within(jobs()).findByText('No job runs yet.')).toBeDefined();
  });

  it('reads live runs again while the page is open, until they end', async () => {
    answer(
      listRuns,
      runs({ liveRuns: [runOf()] }),
      runs({
        pastRuns: [
          runOf({ state: 'finished', doneCount: 500, failedCount: 0, endedAt: hoursAgo(0) }),
        ],
      }),
    );
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    expect(await screen.findByText('308 of 500 done · 4 failed')).toBeDefined();
    expect(await screen.findByText('500 of 500 done', {}, { timeout: 5000 })).toBeDefined();
    expect(within(jobs()).queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('is hidden from a Member or Viewer', () => {
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands={false} />);

    expect(screen.queryByRole('region', { name: 'Jobs' })).toBeNull();
    expect(api.calls).not.toContain(listRuns);
  });
});
