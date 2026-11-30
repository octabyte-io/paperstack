// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { Plugin, PluginList } from '@/plugin-list';
import { PluginsSettings } from './plugins-settings';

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

const ann = {
  id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c90',
  name: 'Ann Lee',
  email: 'ann@example.com',
  deactivated: false,
};
const at = '2026-10-21T09:00:00.000Z';
const apiKey = { key: 'apiKey', label: 'API key' };
const signature = { key: 'signature', label: 'Signature' };

const settingsCheck = (
  enabled: boolean,
  missingSettings: { key: string; label: string }[],
): Plugin => ({
  name: 'settings-check',
  displayName: 'Settings check',
  description: null,
  version: '1.0.0',
  paperstack: '*',
  scopes: [],
  events: [],
  commands: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'no',
  settingsSection: null,
  adds: [],
  state: enabled ? 'enabled' : 'installed',
  runs: enabled && missingSettings.length === 0,
  installed: {
    version: '1.0.0',
    enabled,
    installedAt: at,
    installedBy: ann,
    switchedAt: enabled ? at : null,
    switchedBy: enabled ? ann : null,
    approvedScopes: [],
    approvedAt: null,
    approvedBy: null,
    missingSettings,
  },
  problems: [],
});

const listOf = (plugins: Plugin[]): PluginList => ({
  paperstackVersion: '0.9.0',
  plugins,
  unreadable: [],
  kept: [],
});

/** The settings check plugin's settings as the api reads them: a signature and an API key. */
const settingsAnswer = {
  missingRequired: ['apiKey'],
  settings: [
    {
      key: 'signature',
      type: 'text',
      label: 'Signature',
      help: null,
      required: true,
      default: null,
      minLength: null,
      maxLength: null,
      pattern: null,
      patternMessage: null,
      multiline: false,
      value: 'Ann',
    },
    {
      key: 'apiKey',
      type: 'secret',
      label: 'API key',
      help: null,
      required: true,
      state: 'notSet',
      setAt: null,
      setBy: null,
    },
  ],
};

beforeEach(() => {
  api.answers.clear();
});

afterEach(cleanup);

function show(plugins: Plugin[]) {
  const user = userEvent.setup();
  render(<PluginsSettings mayRunCommands list={listOf(plugins)} />);
  return user;
}

const rowOf = (name: string) =>
  screen.getAllByRole('row', { hidden: true }).find((row) => row.textContent.includes(name)) ??
  document.body;

async function turnOn(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'More for Settings check' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Turn on…' }));
  return screen.findByRole('dialog', { name: 'Turn on Settings check?' });
}

describe('a plugin with a required setting empty, on Settings → Plugins', () => {
  it('shows a plugin that is on as Needs settings, naming the empty fields', () => {
    show([settingsCheck(true, [signature, apiKey])]);

    const row = within(rowOf('Settings check'));
    expect(row.getByText('Needs settings')).toBeDefined();
    expect(row.getByText('Signature, API key')).toBeDefined();
    expect(row.queryByText('Enabled')).toBeNull();
  });

  it('lists what to fill in beside the turn-on button', async () => {
    const user = show([settingsCheck(false, [signature, apiKey])]);

    const dialog = within(await turnOn(user));

    const checklist = dialog.getByRole('list', { name: 'Before turning it on' });
    expect(
      within(checklist)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Fill in Signature first', 'Fill in API key first']);
  });

  it('opens the settings form with the empty fields marked when turning on is refused for them', async () => {
    api.answers.set('POST /api/v1/plugins/settings-check/enable', {
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'plugin_needs_settings',
        detail: 'Fill in API key first.',
        settings: ['apiKey'],
      },
    });
    api.answers.set('GET /api/v1/plugins/settings-check/settings', {
      status: 200,
      body: settingsAnswer,
    });
    // Listed before the signature was saved: the api has the last word.
    const user = show([settingsCheck(false, [])]);

    const dialog = within(await turnOn(user));
    await user.click(dialog.getByRole('button', { name: 'Approve and turn on' }));

    const panel = await screen.findByRole('dialog', { name: 'Details for Settings check' });
    const form = within(panel);
    expect(await form.findByText('Fill in API key to turn Settings check on.')).toBeDefined();
    expect(within(form.getByTestId('needed-apiKey')).getByText('API key')).toBeDefined();
    expect(form.queryByTestId('needed-signature')).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Turn on Settings check?' })).toBeNull();
  });

  /** Opens the plugin's details, types an API key and saves it, the api answering `missingRequired`. */
  async function saveApiKey(user: ReturnType<typeof userEvent.setup>, missingRequired: string[]) {
    api.answers.set('GET /api/v1/plugins/settings-check/settings', {
      status: 200,
      body: settingsAnswer,
    });
    api.answers.set('PATCH /api/v1/plugins/settings-check/settings', {
      status: 200,
      body: {
        missingRequired,
        settings: settingsAnswer.settings.map((setting) =>
          setting.key === 'apiKey' ? { ...setting, state: 'set', setAt: at, setBy: ann } : setting,
        ),
      },
    });
    await user.click(rowOf('Settings check'));
    const panel = within(await screen.findByRole('dialog', { name: 'Details for Settings check' }));
    await user.type(await panel.findByLabelText('API key'), 'sk-live-1234');
    await user.click(panel.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Settings check settings saved')).toBeDefined();
  }

  it('shows a plugin that is on as Enabled again once its empty fields are saved, without a reload', async () => {
    const user = show([settingsCheck(true, [apiKey])]);

    await saveApiKey(user, []);

    const row = within(rowOf('Settings check'));
    expect(row.getByText('Enabled')).toBeDefined();
    expect(row.queryByText('Needs settings')).toBeNull();
    expect(row.queryByText('API key')).toBeNull();
  });

  it('lists only what is still empty beside the turn-on button after a save', async () => {
    const user = show([settingsCheck(false, [signature, apiKey])]);

    await saveApiKey(user, ['signature']);
    await user.click(screen.getByRole('button', { name: 'Close details' }));

    const dialog = within(await turnOn(user));
    const checklist = dialog.getByRole('list', { name: 'Before turning it on' });
    expect(
      within(checklist)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Fill in Signature first']);
  });
});
