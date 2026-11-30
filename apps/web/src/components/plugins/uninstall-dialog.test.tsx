// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components, paths } from '@/lib/api/schema.gen';
import type { Plugin, PluginList } from '@/plugin-list';
import { PluginsSettings } from './plugins-settings';

/** What the fake api is sent (address with its query), and what it answers to each. */
const api = vi.hoisted(() => ({
  sent: [] as string[],
  answers: new Map<string, { status: number; body?: unknown }>(),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: (request: Request) => {
        const { pathname, search } = new URL(request.url);
        api.sent.push(`${request.method} ${pathname}${search}`);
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

const autoTag: Plugin = {
  name: 'auto-tag',
  displayName: 'Auto-tag by file type',
  description: 'Tags each new document by its file type.',
  version: '1.0.0',
  paperstack: '>=0.9.0 <1.0.0',
  scopes: ['documents:read'],
  events: [],
  commands: [],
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
  problems: [],
};

const available: Plugin = { ...autoTag, state: 'available', installed: null };

const twoRecords: components['schemas']['PluginDataSize'] = {
  hasTables: true,
  records: 2,
  sizeMb: 0.05,
  tables: [{ name: 'tagged_documents', label: 'Tagged documents', records: 2, sizeMb: 0.05 }],
};

const listOf = (plugins: Plugin[]): PluginList => ({
  paperstackVersion: '0.9.0',
  plugins,
  unreadable: [],
  kept: [],
});

beforeEach(() => {
  api.sent = [];
  api.answers.clear();
  api.answers.set('DELETE /api/v1/plugins/auto-tag', { status: 204 });
  api.answers.set('GET /api/v1/plugins', { status: 200, body: listOf([available]) });
});

afterEach(cleanup);

/** Shows Settings → Plugins with Auto-tag installed, keeping `size`, and opens its Uninstall pop-up. */
async function uninstalling(size: components['schemas']['PluginDataSize']) {
  api.answers.set('GET /api/v1/plugins/auto-tag/data', { status: 200, body: size });
  const user = userEvent.setup();
  render(<PluginsSettings list={listOf([autoTag])} mayRunCommands={false} />);
  await user.click(screen.getByRole('button', { name: 'More for Auto-tag by file type' }));
  await user.click(
    within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Uninstall…' }),
  );
  const dialog = screen.getByRole('dialog', { name: 'Uninstall Auto-tag by file type?' });
  return { user, dialog };
}

const uninstalled = async () =>
  waitFor(() => {
    expect(api.sent).toContain('GET /api/v1/plugins');
  });

describe('uninstalling a plugin', () => {
  it('lists what always goes: its install and approval, settings and secrets, tokens and job runs', async () => {
    const { dialog } = await uninstalling(twoRecords);

    const always = within(within(dialog).getByRole('region', { name: 'Always removed' }))
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(always).toEqual([
      'Its install and the scopes you approved',
      'Its settings and secrets',
      'Its plugin tokens and job runs',
    ]);
    expect(dialog.textContent).toContain('Your documents, tags and fields are never changed');
  });

  it('picks "Keep its data" first, and uninstalls keeping it', async () => {
    const { user, dialog } = await uninstalling(twoRecords);

    const keep = await within(dialog).findByRole('radio', { name: /Keep its data/ });
    expect(keep).toHaveProperty('checked', true);
    expect(within(dialog).getByRole('radio', { name: /Delete its data/ })).toHaveProperty(
      'checked',
      false,
    );
    expect(dialog.textContent).toContain('Its data: 2 records');
    await user.click(within(dialog).getByRole('button', { name: 'Uninstall' }));

    await uninstalled();
    expect(api.sent).toContain('DELETE /api/v1/plugins/auto-tag?data=keep');
  });

  it('keeps "Delete its data" disabled until the plugin’s exact name is typed', async () => {
    const { user, dialog } = await uninstalling(twoRecords);

    await user.click(await within(dialog).findByRole('radio', { name: /Delete its data/ }));
    const button = within(dialog).getByRole('button', { name: 'Uninstall and delete data' });
    const typed = within(dialog).getByRole('textbox', { name: 'Type auto-tag to confirm' });
    expect(button).toHaveProperty('disabled', true);
    await user.type(typed, 'Auto-tag');
    expect(button).toHaveProperty('disabled', true);
    await user.clear(typed);
    await user.type(typed, 'auto-tag');
    expect(button).toHaveProperty('disabled', false);
    await user.click(button);

    await uninstalled();
    expect(api.sent).toContain('DELETE /api/v1/plugins/auto-tag?data=delete');
  });

  it('asks nothing about data for a plugin that keeps none', async () => {
    const { user, dialog } = await uninstalling({
      hasTables: false,
      records: 0,
      sizeMb: null,
      tables: [],
    });

    expect(
      await within(dialog).findByText(
        'This plugin keeps no data of its own, so there is nothing to keep or delete.',
      ),
    ).toBeDefined();
    expect(within(dialog).queryByRole('radio')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Uninstall' }));

    await uninstalled();
    expect(api.sent).toContain('DELETE /api/v1/plugins/auto-tag?data=keep');
  });

  it('takes a held-off plugin off the list, strip included, once uninstalled', async () => {
    api.answers.set('GET /api/v1/plugins', { status: 500, body: {} });
    api.answers.set('GET /api/v1/plugins/auto-tag/data', { status: 200, body: twoRecords });
    const user = userEvent.setup();
    render(
      <PluginsSettings list={listOf([{ ...autoTag, state: 'missing' }])} mayRunCommands={false} />,
    );
    expect(screen.getByRole('region', { name: 'Can’t run here' })).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'More for Auto-tag by file type' }));
    await user.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Uninstall…' }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Uninstall Auto-tag by file type?' });
    await within(dialog).findByRole('radio', { name: /Keep its data/ });
    await user.click(within(dialog).getByRole('button', { name: 'Uninstall' }));

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Can’t run here' })).toBeNull();
    });
    expect(screen.getByText('No plugins yet')).toBeDefined();
  });
});
