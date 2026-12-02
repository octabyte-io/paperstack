// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { PluginJobRun } from '@/plugin-commands';
import type { Plugin, PluginList } from '@/plugin-list';
import { PluginsSettings } from './plugins-settings';

// A plugin's details panel on Settings › Plugins is a quick look: its name, its next step, an
// at-a-glance card and its problems, with Open details leading to its page for the rest.

/** What the fake api answers to each method and address. */
const api = vi.hoisted(() => ({
  answers: new Map<string, { status: number; body?: unknown }>(),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const path = new URL(request.url).pathname;
        const answer = api.answers.get(`${request.method} ${path}`) ?? { status: 500, body: {} };
        return Promise.resolve(Response.json(answer.body ?? {}, { status: answer.status }));
      },
    }),
}));

const ann = { id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c90', name: 'Ann Lee', deactivated: false };
const at = '2026-10-21T09:00:00.000Z';
const testStart = Date.now();
const hoursAgo = (hours: number) => new Date(testStart - hours * 3_600_000).toISOString();

/** Plugin `name`, installed on or off (or not installed for `null`), needing nothing unless told. */
const pluginOf = (
  name: string,
  displayName: string,
  enabled: boolean | null,
  fields: Partial<Plugin> = {},
): Plugin => ({
  name,
  displayName,
  description: null,
  version: '1.2.0',
  paperstack: '>=1.0.0',
  scopes: ['documents:read', 'trash:delete'],
  events: ['document.created'],
  commands: [],
  official: 'no',
  settingsSection: null,
  adds: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  state: enabled === null ? 'available' : enabled ? 'enabled' : 'installed',
  runs: enabled === true,
  installed:
    enabled === null
      ? null
      : {
          version: '1.2.0',
          enabled,
          installedAt: at,
          installedBy: ann,
          switchedAt: null,
          switchedBy: null,
          approvedScopes: enabled ? ['documents:read', 'trash:delete'] : [],
          approvedAt: null,
          approvedBy: null,
          missingSettings: [],
        },
  problems: [],
  ...fields,
});

const listOf = (plugins: Plugin[]): PluginList => ({
  paperstackVersion: '1.0.0',
  plugins,
  unreadable: [],
  kept: [],
});

const runOf = (fields: Partial<PluginJobRun>): PluginJobRun => ({
  id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91',
  job: 'read-all',
  jobLabel: 'Read documents not read yet',
  state: 'finished',
  startedHow: 'command',
  command: 'read-all',
  startedBy: ann,
  itemCount: 12,
  doneCount: 12,
  failedCount: 0,
  problem: null,
  retryOf: null,
  stoppedWhy: null,
  stoppedBy: null,
  createdAt: hoursAgo(3),
  startedAt: hoursAgo(3),
  endedAt: hoursAgo(3),
  ...fields,
});

const noRuns = { commandRuns: [], liveRuns: [], pastRuns: [], eventRunDays: [] };

beforeEach(() => {
  api.answers.clear();
});

afterEach(cleanup);

/** Settings › Plugins with `plugins`, the details of `opened` open in the panel. */
async function openDetails(plugins: Plugin[], opened: string) {
  const user = userEvent.setup();
  render(<PluginsSettings mayRunCommands list={listOf(plugins)} />);
  await user.click(rowOf(opened));
  return user;
}

const rowOf = (name: string) => {
  const row = screen.getAllByRole('row').find((shown) => shown.dataset.plugin === name);
  if (!row) throw new Error(`No row for ${name}`);
  return row;
};

const panel = () => within(screen.getByRole('dialog', { name: /^Details for/ }));

/** The at-a-glance card's value for fact `name`. */
const glance = (name: string) => panel().getByText(name).nextSibling?.textContent;

describe('a plugin’s details panel', () => {
  it('shows its name with its Official badge and version, and its description cut to four lines', async () => {
    const description = 'Reads the words in scans and photos, so search finds them.';
    await openDetails([pluginOf('ocr', 'OCR', false, { official: 'yes', description })], 'ocr');

    expect(panel().getByRole('heading', { name: 'OCR' })).toBeDefined();
    expect(panel().getByText('Official')).toBeDefined();
    expect(panel().getByText('Version 1.2.0')).toBeDefined();
    const shown = panel().getByText(description);
    expect(shown.className).toContain('line-clamp-4');
    expect(shown.getAttribute('title')).toBe(description);
  });

  it('offers Open details, a link to the plugin’s page', async () => {
    await openDetails([pluginOf('ocr', 'OCR', false)], 'ocr');

    const open = panel().getByRole('link', { name: 'Open details' });
    expect(open.getAttribute('href')).toBe('/settings/plugins/ocr');
  });

  it.each([
    [null, 'Install', 'Install OCR?'],
    [false, 'Turn on', 'Turn on OCR?'],
    [true, 'Turn off', 'Turn off OCR?'],
  ])(
    'offers its next step beside Open details, opening the ⋯ menu’s pop-up (on: %s)',
    async (enabled, step, popUp) => {
      const user = await openDetails([pluginOf('ocr', 'OCR', enabled)], 'ocr');

      const button = panel().getByRole('button', { name: step });
      expect(
        panel().getByRole('link', { name: 'Open details' }).parentElement?.contains(button),
      ).toBe(true);
      await user.click(button);

      expect(await screen.findByRole('dialog', { name: popUp })).toBeDefined();
    },
  );

  it('offers no next step to a plugin that can’t take one', async () => {
    await openDetails(
      [
        pluginOf('too-new', 'Too New', null, {
          state: 'doesnt_fit',
          problems: ['It needs PaperStack ^2.0.0, and this is 1.0.0.'],
        }),
      ],
      'too-new',
    );

    expect(panel().queryByRole('button', { name: 'Install' })).toBeNull();
    expect(panel().getByRole('link', { name: 'Open details' })).toBeDefined();
  });

  it('shows its state, what it needs and what needs it at a glance', async () => {
    const ai = pluginOf('ai', 'AI', false, {
      requires: [{ name: 'ocr', displayName: 'OCR', range: '>=1.0.0' }],
    });
    const ocr = pluginOf('ocr', 'OCR', true, {
      neededBy: [{ name: 'ai', displayName: 'AI', enabled: false }],
    });
    const user = await openDetails([ai, ocr], 'ai');

    const card = within(panel().getByRole('region', { name: 'At a glance' }));
    expect(card.getByText('State').nextSibling?.textContent).toBe('Installed');
    expect(card.getByRole('list', { name: 'Requires' }).textContent).toContain('OCR>=1.0.0');

    await user.click(
      within(card.getByRole('list', { name: 'Requires' })).getByRole('button', { name: 'OCR' }),
    );

    expect(screen.getByRole('dialog', { name: 'Details for OCR' })).toBeDefined();
    expect(
      within(panel().getByRole('list', { name: 'Needed by' })).getByRole('button', {
        name: 'AI',
      }),
    ).toBeDefined();
  });

  it('says its settings are complete when nothing required is empty', async () => {
    await openDetails([pluginOf('ocr', 'OCR', true)], 'ocr');

    expect(glance('Settings')).toBe('Complete');
  });

  it('names the empty required settings, linking to its Settings tab', async () => {
    const missingSettings = [
      { key: 'signature', label: 'Signature' },
      { key: 'apiKey', label: 'API key' },
    ];
    const plugin = pluginOf('ocr', 'OCR', true, { state: 'enabled', runs: false });
    await openDetails(
      [{ ...plugin, installed: plugin.installed && { ...plugin.installed, missingSettings } }],
      'ocr',
    );

    expect(glance('Settings')).toBe('Signature, API key empty · Fill in');
    expect(panel().getByRole('link', { name: 'Fill in' }).getAttribute('href')).toBe(
      '/settings/plugins/ocr?tab=settings&needs=signature%2CapiKey',
    );
  });

  it('shows no settings line for a plugin not installed', async () => {
    await openDetails([pluginOf('ocr', 'OCR', null)], 'ocr');

    expect(panel().queryByText('Settings')).toBeNull();
  });

  it('shows its last job run, of a command or an event', async () => {
    api.answers.set('GET /api/v1/plugins/ocr/runs', {
      status: 200,
      body: {
        ...noRuns,
        pastRuns: [runOf({ endedAt: hoursAgo(5) })],
        eventRunDays: [
          {
            job: 'read-new',
            jobLabel: 'Read new documents',
            day: '2026-10-21',
            runCount: 1,
            finishedCount: 0,
            finishedWithFailuresCount: 1,
            failedCount: 0,
            stoppedCount: 0,
            lastEndedAt: hoursAgo(2),
            runs: [
              runOf({
                job: 'read-new',
                jobLabel: 'Read new documents',
                startedHow: 'event',
                command: null,
                state: 'finished_with_failures',
                failedCount: 2,
                endedAt: hoursAgo(2),
              }),
            ],
          },
        ],
      },
    });
    await openDetails([pluginOf('ocr', 'OCR', true)], 'ocr');

    await waitFor(() => {
      expect(glance('Last job run')).toBe('Read new documents: 2 failed, 2 hours ago');
    });
  });

  it('shows a job still running as its last job run', async () => {
    api.answers.set('GET /api/v1/plugins/ocr/runs', {
      status: 200,
      body: {
        ...noRuns,
        liveRuns: [runOf({ state: 'running', endedAt: null })],
        pastRuns: [runOf({ endedAt: hoursAgo(1) })],
      },
    });
    await openDetails([pluginOf('ocr', 'OCR', true)], 'ocr');

    await waitFor(() => {
      expect(glance('Last job run')).toBe('Read documents not read yet: running');
    });
  });

  it('says when it has run no job yet', async () => {
    api.answers.set('GET /api/v1/plugins/ocr/runs', { status: 200, body: noRuns });
    await openDetails([pluginOf('ocr', 'OCR', true)], 'ocr');

    await waitFor(() => {
      expect(glance('Last job run')).toBe('None yet');
    });
  });

  it('shows its problems, since they stop it from running', async () => {
    await openDetails(
      [
        pluginOf('too-new', 'Too New', null, {
          state: 'doesnt_fit',
          problems: ['It needs PaperStack ^2.0.0, and this is 1.0.0.'],
        }),
      ],
      'too-new',
    );

    expect(
      within(panel().getByRole('region', { name: 'Problems' })).getByText(
        'It needs PaperStack ^2.0.0, and this is 1.0.0.',
      ),
    ).toBeDefined();
  });

  it('leaves its settings, commands and jobs, what it adds, scopes and events to its page', async () => {
    api.answers.set('GET /api/v1/plugins/ocr/runs', { status: 200, body: noRuns });
    await openDetails(
      [
        pluginOf('ocr', 'OCR', true, {
          commands: [
            { key: 'read-all', label: 'Read all', description: 'Reads them all.', confirm: null },
          ],
          adds: [
            {
              point: 'document.toolbar',
              key: 'read',
              label: 'Read again',
              seenFrom: 'member',
              level: null,
            },
          ],
          requires: [{ name: 'image-tools', displayName: 'Image tools', range: '^2.0.0' }],
          unmetNeeds: [
            {
              name: 'image-tools',
              displayName: 'Image tools',
              range: '^2.0.0',
              problem: 'not_installed',
              version: '',
              why: 'it isn’t installed',
            },
          ],
        }),
        pluginOf('image-tools', 'Image tools', null),
      ],
      'ocr',
    );

    for (const part of [
      'Settings',
      'Commands',
      'Jobs',
      'Adds to PaperStack',
      'Scopes asked for',
      'Events it hears',
      'Ready to run?',
    ]) {
      expect(panel().queryByRole('region', { name: part })).toBeNull();
    }
    expect(panel().queryByRole('button', { name: 'Read all' })).toBeNull();
    expect(panel().queryByRole('button', { name: 'Save changes' })).toBeNull();
  });
});

describe('a plugin’s name on Settings › Plugins', () => {
  it('links to its page', () => {
    render(<PluginsSettings mayRunCommands list={listOf([pluginOf('ocr', 'OCR', false)])} />);

    const link = within(rowOf('ocr')).getByRole('link', { name: 'OCR' });
    expect(link.getAttribute('href')).toBe('/settings/plugins/ocr');
  });

  it('opens its page in a new tab on Ctrl-click, without opening the panel', async () => {
    const user = userEvent.setup();
    render(<PluginsSettings mayRunCommands list={listOf([pluginOf('ocr', 'OCR', false)])} />);

    await user.keyboard('[ControlLeft>]');
    await user.click(within(rowOf('ocr')).getByRole('link', { name: 'OCR' }));
    await user.keyboard('[/ControlLeft]');

    expect(screen.queryByRole('dialog', { name: /^Details for/ })).toBeNull();
  });

  it('leaves a click elsewhere on the row opening the panel', async () => {
    await openDetails([pluginOf('ocr', 'OCR', false)], 'ocr');

    expect(screen.getByRole('dialog', { name: 'Details for OCR' })).toBeDefined();
  });
});
