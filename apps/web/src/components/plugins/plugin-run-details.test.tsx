// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { PluginJobRun } from '@/plugin-commands';
import type { Plugin } from '@/plugin-list';
import { PluginPageOn } from '@/testing/plugin-page-on';

/** The calls the fake api got, and its answers by address. */
const api = vi.hoisted(() => ({
  calls: [] as string[],
  answers: new Map<string, { status: number; body: unknown }>(),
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
        const answer = api.answers.get(call) ?? { status: 500, body: {} };
        return Promise.resolve(Response.json(answer.body, { status: answer.status }));
      },
    }),
}));

const runId = '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91';
const newId = '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c93';
const listRuns = 'GET /api/v1/plugins/chores/runs';
const readRun = `GET /api/v1/plugins/chores/runs/${runId}`;
const retryCall = `POST /api/v1/plugins/chores/runs/${runId}/retry`;

const omar = { id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c92', name: 'Omar Ali', deactivated: false };

const runOf = (fields: Partial<PluginJobRun> = {}): PluginJobRun => ({
  id: runId,
  job: 'sort',
  jobLabel: 'Sort',
  state: 'finished_with_failures',
  startedHow: 'command',
  command: 'sort-all',
  retryOf: null,
  startedBy: omar,
  itemCount: 500,
  doneCount: 350,
  failedCount: 150,
  problem: null,
  stoppedWhy: null,
  stoppedBy: null,
  createdAt: '2026-10-25T09:00:00.000Z',
  startedAt: '2026-10-25T09:00:00.000Z',
  endedAt: '2026-10-25T09:30:00.000Z',
  ...fields,
});

const failedItems = Array.from({ length: 100 }, (_, index) => ({
  item: `doc-${String(index + 1)}`,
  error: `Could not sort doc-${String(index + 1)}`,
}));

const choresIn = (state: Plugin['state']): Plugin => ({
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
  state,
  runs: state === 'enabled',
  installed: {
    version: '1.0.0',
    enabled: state === 'enabled',
    installedAt: '2026-10-12T09:00:00.000Z',
    installedBy: omar,
    switchedAt: null,
    missingSettings: [],
    switchedBy: null,
    approvedScopes: [],
    approvedAt: null,
    approvedBy: null,
  },
  problems: [],
});

const answer = (call: string, body: unknown, status = 200) => {
  api.answers.set(call, { status, body });
};

const pastRuns = (...runs: PluginJobRun[]) => ({ commandRuns: [], liveRuns: [], pastRuns: runs });

/** Renders Chores' page in `state` with `run` among its past runs, and opens the run's details. */
const openDetails = async (run: PluginJobRun, state: Plugin['state'] = 'enabled') => {
  answer(listRuns, pastRuns(run));
  answer(readRun, { ...run, failedItems: run.failedCount > 0 ? failedItems : [] });
  render(<PluginPageOn tab="jobs" plugin={choresIn(state)} mayRunCommands />);
  await userEvent.click(await screen.findByRole('button', { name: 'Details of this run of Sort' }));
  return screen.getByRole('dialog', { name: 'Details of this run of Sort' });
};

beforeEach(() => {
  api.calls = [];
  api.answers.clear();
});

afterEach(cleanup);

describe('a job run’s details panel', () => {
  it('shows the run’s facts and its first 100 failed items with their errors', async () => {
    const panel = await openDetails(runOf());

    expect(within(panel).getByText('Finished with failures')).toBeDefined();
    expect(within(panel).getByText('Command Sort all')).toBeDefined();
    expect(within(panel).getByText('Omar Ali')).toBeDefined();
    expect(within(panel).getByText('350 of 500 done · 150 failed')).toBeDefined();
    const list = await within(panel).findByRole('region', { name: 'Failed items' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(100);
    expect(items[0]?.textContent).toBe('doc-1Could not sort doc-1');
    expect(within(list).getByText('Showing the first 100 of 150.')).toBeDefined();
  });

  it('links every failed item as a CSV download', async () => {
    const panel = await openDetails(runOf());

    const link = await within(panel).findByRole('link', { name: 'Download all as CSV' });
    expect(link.getAttribute('href')).toBe(
      `/api/v1/plugins/chores/runs/${runId}/failed-items/download`,
    );
    expect(link.hasAttribute('download')).toBe(true);
  });

  it('shows why a stopped run ended', async () => {
    const panel = await openDetails(
      runOf({ state: 'stopped', stoppedWhy: 'person', stoppedBy: omar }),
    );

    expect(within(panel).getByText('Stopped by Omar Ali')).toBeDefined();
  });

  it('tries the failed ones again and opens the new run', async () => {
    const retried = runOf({
      id: newId,
      state: 'waiting',
      startedHow: 'retry',
      command: null,
      retryOf: runId,
      itemCount: 150,
      doneCount: 0,
      failedCount: 0,
      endedAt: null,
    });
    answer(retryCall, retried);
    answer(`GET /api/v1/plugins/chores/runs/${newId}`, { ...retried, failedItems: [] });
    const panel = await openDetails(runOf());

    await userEvent.click(within(panel).getByRole('button', { name: 'Try the failed ones again' }));

    await waitFor(() => {
      expect(api.calls).toContain(retryCall);
    });
    expect(await within(panel).findByText('Retry of an earlier run')).toBeDefined();
    expect(within(panel).getByText('0 of 150 done')).toBeDefined();
    expect(within(panel).queryByRole('button', { name: 'Try the failed ones again' })).toBeNull();
  });

  it('shows why a retry was refused', async () => {
    answer(
      retryCall,
      {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'plugin_job_run_retrying',
        detail: 'The failed items of this run are being tried again already.',
      },
      409,
    );
    const panel = await openDetails(runOf());

    await userEvent.click(within(panel).getByRole('button', { name: 'Try the failed ones again' }));

    expect((await within(panel).findByRole('alert')).textContent).toBe(
      'The failed items of this run are being tried again already.',
    );
  });

  it('offers no retry while the plugin is off, nor for a run with no failed items', async () => {
    const off = await openDetails(runOf(), 'installed');
    expect(within(off).queryByRole('button', { name: 'Try the failed ones again' })).toBeNull();
    expect(within(off).getByText('Turn the plugin on to try the failed ones again.')).toBeDefined();
    cleanup();

    const clean = await openDetails(runOf({ state: 'finished', doneCount: 500, failedCount: 0 }));
    expect(within(clean).queryByRole('button', { name: 'Try the failed ones again' })).toBeNull();
    expect(within(clean).queryByRole('region', { name: 'Failed items' })).toBeNull();
  });
});
