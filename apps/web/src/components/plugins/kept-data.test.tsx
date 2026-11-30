// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { KeptPluginData, Plugin, PluginList } from '@/plugin-list';
import { PluginsSettings } from './plugins-settings';

/** What the fake api is sent (method and address), and what it answers to each. */
const api = vi.hoisted(() => ({
  sent: [] as string[],
  answers: new Map<string, { status: number; body?: unknown }>(),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const { pathname } = new URL(request.url);
        api.sent.push(`${request.method} ${pathname}`);
        const answer = api.answers.get(`${request.method} ${pathname}`) ?? {
          status: 500,
          body: {},
        };
        return Promise.resolve(
          answer.body === undefined
            ? new Response(null, { status: answer.status })
            : Response.json(answer.body, { status: answer.status }),
        );
      },
    }),
}));

const ann = { id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c90', name: 'Ann Lee', deactivated: false };

const available: Plugin = {
  name: 'auto-tag',
  displayName: 'Auto-tag by file type',
  description: 'Tags each new document by its file type.',
  version: '1.0.0',
  paperstack: '>=0.9.0 <1.0.0',
  scopes: [],
  events: [],
  commands: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'no',
  settingsSection: null,
  adds: [],
  state: 'available',
  runs: false,
  installed: null,
  problems: [],
};

const installed: Plugin = {
  ...available,
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'no',
  settingsSection: null,
  adds: [],
  state: 'installed',
  runs: false,
  installed: {
    version: '1.0.0',
    enabled: false,
    installedAt: '2026-10-21T09:00:00.000Z',
    installedBy: ann,
    switchedAt: null,
    switchedBy: null,
    approvedScopes: [],
    approvedAt: null,
    approvedBy: null,
    missingSettings: [],
  },
};

const keptAutoTag: KeptPluginData = {
  name: 'auto-tag',
  displayName: 'Auto-tag by file type',
  data: {
    hasTables: true,
    records: 2,
    sizeMb: 0.05,
    tables: [{ name: 'tagged_documents', label: 'Tagged documents', records: 2, sizeMb: 0.05 }],
  },
};

const listOf = (plugins: Plugin[], kept: KeptPluginData[]): PluginList => ({
  paperstackVersion: '0.9.0',
  plugins,
  unreadable: [],
  kept,
});

beforeEach(() => {
  api.sent = [];
  api.answers.clear();
});

afterEach(cleanup);

const keptRegion = () => screen.getByRole('region', { name: 'Kept data' });

/** The Kept row of the plugin shown as `displayName`. */
const keptRow = (displayName: string) =>
  within(keptRegion()).getByRole('listitem', { name: displayName });

describe('the Kept row', () => {
  it('shows kept data with its size, Delete data and Install again', () => {
    render(<PluginsSettings list={listOf([available], [keptAutoTag])} mayRunCommands={false} />);

    const row = keptRow('Auto-tag by file type');
    expect(within(row).getByText('Kept')).toBeDefined();
    expect(row.textContent).toContain('2 records · under 0.1 MB');
    expect(within(row).getByRole('button', { name: 'Delete data' })).toBeDefined();
    expect(within(row).getByRole('button', { name: 'Install again' })).toBeDefined();
  });

  it('shows nothing when no data is kept', () => {
    render(<PluginsSettings list={listOf([available], [])} mayRunCommands={false} />);

    expect(screen.queryByRole('region', { name: 'Kept data' })).toBeNull();
  });

  it('offers no Install again when the plugin’s folder is gone, even with no plugins listed', () => {
    render(
      <PluginsSettings
        list={listOf([], [{ ...keptAutoTag, data: { ...keptAutoTag.data, sizeMb: null } }])}
        mayRunCommands={false}
      />,
    );

    const row = keptRow('Auto-tag by file type');
    expect(row.textContent).toContain('2 records');
    expect(row.textContent).not.toContain('MB');
    expect(within(row).queryByRole('button', { name: 'Install again' })).toBeNull();
    expect(within(row).getByRole('button', { name: 'Delete data' })).toBeDefined();
  });

  it('installs the plugin again, picking the data up, and leaves the Kept rows', async () => {
    api.answers.set('POST /api/v1/plugins/auto-tag/install', { status: 200, body: installed });
    const user = userEvent.setup();
    render(<PluginsSettings list={listOf([available], [keptAutoTag])} mayRunCommands={false} />);

    await user.click(
      within(keptRow('Auto-tag by file type')).getByRole('button', { name: 'Install again' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Install Auto-tag by file type?' });
    await user.click(within(dialog).getByRole('button', { name: 'Install' }));

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Kept data' })).toBeNull();
    });
    expect(api.sent).toContain('POST /api/v1/plugins/auto-tag/install');
    expect(screen.getByText('Installed')).toBeDefined();
  });

  it('deletes the kept data only once the plugin’s exact name is typed', async () => {
    api.answers.set('DELETE /api/v1/plugins/auto-tag/data', { status: 204 });
    const user = userEvent.setup();
    render(<PluginsSettings list={listOf([available], [keptAutoTag])} mayRunCommands={false} />);

    await user.click(
      within(keptRow('Auto-tag by file type')).getByRole('button', { name: 'Delete data' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Delete Auto-tag by file type’s data?' });
    expect(dialog.textContent).toContain('2 records');
    const button = within(dialog).getByRole('button', { name: 'Delete data' });
    const typed = within(dialog).getByRole('textbox', { name: 'Type auto-tag to confirm' });
    expect(button).toHaveProperty('disabled', true);
    await user.type(typed, 'Auto-tag');
    expect(button).toHaveProperty('disabled', true);
    await user.clear(typed);
    await user.type(typed, 'auto-tag');
    await user.click(button);

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Kept data' })).toBeNull();
    });
    expect(api.sent).toContain('DELETE /api/v1/plugins/auto-tag/data');
  });

  it('keeps the pop-up open with the api’s reason when the delete is refused', async () => {
    api.answers.set('DELETE /api/v1/plugins/auto-tag/data', {
      status: 409,
      body: {
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'plugin_change_in_progress',
        detail: 'Someone else is changing this plugin, try again.',
      },
    });
    const user = userEvent.setup();
    render(<PluginsSettings list={listOf([available], [keptAutoTag])} mayRunCommands={false} />);

    await user.click(
      within(keptRow('Auto-tag by file type')).getByRole('button', { name: 'Delete data' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Delete Auto-tag by file type’s data?' });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'Type auto-tag to confirm' }),
      'auto-tag',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Delete data' }));

    expect(
      await within(dialog).findByText('Someone else is changing this plugin, try again.'),
    ).toBeDefined();
    expect(screen.getByRole('dialog', { name: 'Delete Auto-tag by file type’s data?' })).toBe(
      dialog,
    );
  });
});
