// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { PluginJobRun } from '@/plugin-commands';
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
const runTidy = 'POST /api/v1/plugins/chores/commands/tidy-up/run';
const runForget = 'POST /api/v1/plugins/chores/commands/forget/run';

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const runOf = (command: string, fields: Partial<PluginJobRun> = {}): PluginJobRun => ({
  id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91',
  job: 'tidy',
  jobLabel: 'Tidy',
  state: 'finished',
  startedHow: 'command',
  command,
  startedBy: null,
  itemCount: 1,
  doneCount: 1,
  failedCount: 0,
  problem: null,
  retryOf: null,
  stoppedWhy: null,
  stoppedBy: null,
  createdAt: hoursAgo(2),
  startedAt: hoursAgo(2),
  endedAt: hoursAgo(2),
  ...fields,
});

/** The counts of a live run whose items are not listed yet. */
const notListedYet = { itemCount: 0, doneCount: 0, startedAt: null };

const chores: Plugin = {
  name: 'chores',
  displayName: 'Chores',
  description: null,
  version: '1.0.0',
  paperstack: '*',
  scopes: [],
  events: [],
  commands: [
    {
      key: 'tidy-up',
      label: 'Tidy up',
      description: 'Tidies every document once.',
      confirm: 'Tidy every document now?',
    },
    { key: 'forget', label: 'Forget', description: 'Forgets everything.', confirm: null },
  ],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'no',
  settingsSection: null,
  adds: [],
  state: 'enabled',
  runs: true,
  installed: null,
  problems: [],
};

const answer = (call: string, ...bodies: unknown[]) => {
  api.answers.set(
    call,
    bodies.map((body) => ({ status: 200, body })),
  );
};

const button = (name: string) => screen.getByRole('button', { name });
const isDisabled = (name: string) => button(name).hasAttribute('disabled');

beforeEach(() => {
  api.calls = [];
  api.answers.clear();
  answer(listRuns, { commandRuns: [] });
});

afterEach(cleanup);

describe('the Commands section of a plugin’s page', () => {
  it('shows each command with its description, and the last run’s outcome under it', async () => {
    answer(listRuns, {
      commandRuns: [
        runOf('tidy-up'),
        runOf('forget', { state: 'finished_with_failures', failedCount: 1 }),
      ],
    });
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    expect(screen.getByRole('region', { name: 'Commands' })).toBeDefined();
    expect(screen.getByText('Tidies every document once.')).toBeDefined();
    expect(await screen.findByText('Last run: finished, 2 hours ago')).toBeDefined();
    expect(screen.getByText('Last run: 1 failed, 2 hours ago')).toBeDefined();
  });

  it('shows a live run’s progress from its counts: “Running… 312 of 500”', async () => {
    answer(listRuns, {
      commandRuns: [
        runOf('tidy-up', {
          state: 'running',
          endedAt: null,
          itemCount: 500,
          doneCount: 308,
          failedCount: 4,
        }),
      ],
    });
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    expect(await screen.findByText('Running… 312 of 500')).toBeDefined();
    expect(isDisabled('Tidy up')).toBe(true);
  });

  it('shows how many items of the last run failed: “Last run: 6 failed, 2 hours ago”', async () => {
    answer(listRuns, {
      commandRuns: [
        runOf('tidy-up', {
          state: 'finished_with_failures',
          itemCount: 500,
          doneCount: 494,
          failedCount: 6,
        }),
      ],
    });
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    expect(await screen.findByText('Last run: 6 failed, 2 hours ago')).toBeDefined();
  });

  it('starts a command without a confirm text at once, then greys it with Running…', async () => {
    const waiting = runOf('forget', { state: 'waiting', endedAt: null, ...notListedYet });
    answer(runForget, waiting);
    // Read again once the click's run is live.
    answer(listRuns, { commandRuns: [] }, { commandRuns: [waiting] });
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    await userEvent.click(button('Forget'));

    expect(await screen.findByText('Running…')).toBeDefined();
    expect(isDisabled('Forget')).toBe(true);
    expect(api.calls).toContain(runForget);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks “are you sure?” first for a command with a confirm text: Cancel runs nothing, Run starts it', async () => {
    const waiting = runOf('tidy-up', { state: 'waiting', endedAt: null, ...notListedYet });
    answer(runTidy, waiting);
    // Read again once the click's run is live.
    answer(listRuns, { commandRuns: [] }, { commandRuns: [waiting] });
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    await userEvent.click(button('Tidy up'));
    expect(screen.getByRole('alertdialog', { name: 'Tidy every document now?' })).toBeDefined();
    await userEvent.click(button('Cancel'));
    expect(api.calls).not.toContain(runTidy);

    await userEvent.click(button('Tidy up'));
    await userEvent.click(button('Run'));
    await waitFor(() => {
      expect(api.calls).toContain(runTidy);
    });
    expect(await screen.findByText('Running…')).toBeDefined();
  });

  it('shows why a click was refused', async () => {
    api.answers.set(runForget, [
      {
        status: 409,
        body: {
          type: 'about:blank',
          title: 'Conflict',
          status: 409,
          code: 'plugin_command_running',
          detail: 'Forget is running already.',
        },
      },
    ]);
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    await userEvent.click(button('Forget'));

    expect((await screen.findByRole('alert')).textContent).toBe('Forget is running already.');
  });

  it('reads live runs again while the page is open, until they end', async () => {
    answer(
      listRuns,
      { commandRuns: [runOf('forget', { state: 'running', endedAt: null, ...notListedYet })] },
      { commandRuns: [runOf('forget', { endedAt: new Date().toISOString() })] },
    );
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands />);

    expect(await screen.findByText('Running…')).toBeDefined();
    const ended = await screen.findByText('Last run: finished, just now', {}, { timeout: 5000 });
    expect(ended).toBeDefined();
    expect(isDisabled('Forget')).toBe(false);
  });

  it('greys every command out with “Turn the plugin on to use this.” while the plugin is off', async () => {
    render(<PluginPageOn tab="jobs" plugin={{ ...chores, state: 'installed' }} mayRunCommands />);

    expect(await screen.findAllByText('Turn the plugin on to use this.')).toHaveLength(2);
    expect(isDisabled('Tidy up')).toBe(true);
    expect(isDisabled('Forget')).toBe(true);
  });

  it('is hidden from a Member or Viewer', () => {
    render(<PluginPageOn tab="jobs" plugin={chores} mayRunCommands={false} />);

    expect(screen.queryByRole('region', { name: 'Commands' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Forget' })).toBeNull();
  });
});
