// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { Plugin, PluginList } from '@/plugin-list';
import { PluginsSettings } from './plugins-settings';

/** What the fake api is sent, and what it answers to each method and address. */
const api = vi.hoisted(() => ({
  sent: [] as { method: string; path: string; body?: unknown }[],
  answers: new Map<string, { status: number; body?: unknown }>(),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname;
        const text = await request.text();
        api.sent.push({
          method: request.method,
          path,
          ...(text === '' ? {} : { body: JSON.parse(text) as unknown }),
        });
        const answer = api.answers.get(`${request.method} ${path}`) ?? { status: 500, body: {} };
        return answer.body === undefined
          ? new Response(null, { status: answer.status })
          : Response.json(answer.body, { status: answer.status });
      },
    }),
}));

const ann = { id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c90', name: 'Ann Lee', deactivated: false };
const at = '2026-10-21T09:00:00.000Z';

const hello: Plugin = {
  name: 'hello',
  displayName: 'Hello',
  description: 'Says hello in the worker’s log.',
  version: '1.0.0',
  paperstack: '>=0.2.0 <1.0.0',
  scopes: ['documents:read'],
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

const saved: NonNullable<Plugin['installed']> = {
  version: '1.0.0',
  enabled: false,
  installedAt: at,
  installedBy: ann,
  switchedAt: null,
  switchedBy: null,
  approvedScopes: [],
  approvedAt: null,
  approvedBy: null,
  missingSettings: [],
};

const installed = (plugin: Plugin, fields: Partial<typeof saved> = {}): Plugin => ({
  ...plugin,
  state: fields.enabled ? 'enabled' : 'installed',
  installed: { ...saved, ...fields },
});

const cleaner: Plugin = {
  ...hello,
  name: 'cleaner',
  displayName: 'Cleaner',
  description: 'Empties the trash.',
  scopes: ['documents:read', 'tags:write', 'trash:delete'],
  events: ['document.trashed'],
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
});

afterEach(cleanup);

function show(plugins: Plugin[]) {
  const user = userEvent.setup();
  render(<PluginsSettings mayRunCommands list={listOf(plugins)} />);
  return user;
}

async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('button', { name: `More for ${name}` }));
  return screen.findByRole('menu');
}

const stepsIn = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent);

const rowOf = (name: string) =>
  screen.getAllByRole('row', { hidden: true }).find((row) => row.textContent.includes(name)) ??
  document.body;

describe("a plugin's ⋯ menu on Settings → Plugins", () => {
  it.each<[string, Plugin, string[]]>([
    ['an available plugin', hello, ['Install…', 'Details']],
    ['an installed plugin that is off', installed(hello), ['Turn on…', 'Uninstall…', 'Details']],
    [
      'a plugin that is on',
      installed(hello, { enabled: true, approvedScopes: ['documents:read'] }),
      ['Turn off…', 'Details'],
    ],
    ['a plugin that doesn’t fit', { ...hello, state: 'doesnt_fit' }, ['Details']],
    [
      'an installed plugin that no longer fits, off',
      { ...installed(hello), state: 'doesnt_fit' },
      ['Uninstall…', 'Details'],
    ],
    [
      'a held-off plugin that is still on',
      { ...installed(hello, { enabled: true }), state: 'missing' },
      ['Turn off…', 'Details'],
    ],
    [
      'a held-off plugin that is off',
      { ...installed(hello), state: 'cant_be_read' },
      ['Uninstall…', 'Details'],
    ],
  ])('offers only the steps %s allows', async (_, plugin, steps) => {
    const user = show([plugin]);

    expect(stepsIn(await openMenu(user, 'Hello'))).toEqual(steps);
  });
});

const dialog = (name: string | RegExp) => screen.getByRole('dialog', { name });

const listed = (dialogElement: HTMLElement, part: string) =>
  within(within(dialogElement).getByRole('region', { name: part }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

async function pick(user: ReturnType<typeof userEvent.setup>, name: string, step: string) {
  await user.click(within(await openMenu(user, name)).getByRole('menuitem', { name: step }));
}

const problem = (status: number, code: string, detail: string) => ({
  status,
  body: { type: 'about:blank', title: 'Refused', status, code, detail },
});

describe('installing a plugin', () => {
  it('asks with a plain confirm showing the scopes it will ask for, then shows it Installed', async () => {
    api.answers.set('POST /api/v1/plugins/cleaner/install', {
      status: 200,
      body: installed(cleaner),
    });
    const user = show([cleaner]);

    await pick(user, 'Cleaner', 'Install…');

    const asking = dialog('Install Cleaner?');
    expect(listed(asking, 'It can see')).toEqual(['See and download documentsdocuments:read']);
    expect(listed(asking, 'It can change')).toEqual(['Make and change tagstags:write']);
    expect(listed(asking, 'It can do what can’t be undone')).toEqual([
      'Delete documents in the trash for goodtrash:delete',
    ]);
    await user.click(within(asking).getByRole('button', { name: 'Install' }));

    await waitFor(() => {
      expect(within(rowOf('Cleaner')).getByText('Installed')).toBeDefined();
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(api.sent).toEqual([{ method: 'POST', path: '/api/v1/plugins/cleaner/install' }]);
  });

  it.each([
    [409, 'plugin_change_in_progress', 'Someone else is changing Hello. Try again in a moment.'],
    [422, 'plugin_step_failed', 'Hello’s install step failed: no disk.'],
    [422, 'plugin_step_timed_out', 'Hello’s install step took longer than 30 seconds.'],
    [503, 'plugin_worker_down', 'The worker isn’t answering.'],
  ])(
    'shows a %s %s in the pop-up with its reason, changing nothing',
    async (status, code, detail) => {
      api.answers.set('POST /api/v1/plugins/hello/install', problem(status, code, detail));
      const user = show([hello]);

      await pick(user, 'Hello', 'Install…');
      await user.click(within(dialog('Install Hello?')).getByRole('button', { name: 'Install' }));

      const alert = await within(dialog('Install Hello?')).findByRole('alert');
      expect(alert.textContent).toBe(`Not installed${detail}`);
      expect(within(rowOf('Hello')).getByText('Not installed')).toBeDefined();
    },
  );

  it("says the server had trouble when the api doesn't answer well", async () => {
    const user = show([hello]);

    await pick(user, 'Hello', 'Install…');
    await user.click(within(dialog('Install Hello?')).getByRole('button', { name: 'Install' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      "PaperStack's server had a problem",
    );
  });
});

describe('turning a plugin on', () => {
  it('opens the approval pop-up with its scopes grouped, its events and where it works', async () => {
    const user = show([installed(cleaner)]);

    await pick(user, 'Cleaner', 'Turn on…');

    const approval = dialog('Turn on Cleaner?');
    expect(listed(approval, 'It can see')).toEqual(['See and download documentsdocuments:read']);
    expect(listed(approval, 'It can change')).toEqual(['Make and change tagstags:write']);
    const undone = within(approval).getByRole('region', { name: 'It can do what can’t be undone' });
    expect(undone.textContent).toContain('This can’t be undone.');
    expect(listed(approval, 'It hears when')).toEqual(['document.trashed']);
    expect(within(approval).getByRole('region', { name: 'Where it works' }).textContent).toContain(
      'Every folder and document that isn’t limited',
    );
  });

  it('asks the same for a plugin that adds buttons and sections, since they grant nothing new', async () => {
    const adding: Plugin = {
      ...cleaner,
      adds: [
        {
          point: 'document.toolbar',
          key: 'sweep',
          label: 'Sweep',
          seenFrom: 'member',
          level: 'edit',
        },
        {
          point: 'document.sections',
          key: 'swept',
          label: 'Swept',
          seenFrom: 'viewer',
          level: 'view',
        },
      ],
    };
    const user = show([installed(adding)]);

    await pick(user, 'Cleaner', 'Turn on…');

    const approval = dialog('Turn on Cleaner?');
    expect(
      within(approval)
        .getAllByRole('region')
        .map((region) => region.getAttribute('aria-label')),
    ).toEqual([
      'It can see',
      'It can change',
      'It can do what can’t be undone',
      'It hears when',
      'Where it works',
    ]);
    expect(within(approval).queryByText('Sweep')).toBeNull();
  });

  it('words the Auto-tag by file type example’s two scopes plainly, saying it may delete documents', async () => {
    const autoTag: Plugin = {
      ...hello,
      name: 'auto-tag',
      displayName: 'Auto-tag by file type',
      scopes: ['documents:write', 'tags:write'],
      events: ['document.created', 'version.created'],
    };
    const user = show([installed(autoTag)]);

    await pick(user, 'Auto-tag by file type', 'Turn on…');

    const approval = dialog('Turn on Auto-tag by file type?');
    expect(listed(approval, 'It can change')).toEqual([
      'Upload, change and delete documentsdocuments:write',
      'Make and change tagstags:write',
    ]);
    expect(listed(approval, 'It hears when')).toEqual(['document.created', 'version.created']);
  });

  it('saves nothing on Cancel, leaving it installed and off', async () => {
    const user = show([installed(cleaner)]);

    await pick(user, 'Cleaner', 'Turn on…');
    await user.click(within(dialog('Turn on Cleaner?')).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(api.sent).toEqual([]);
    expect(within(rowOf('Cleaner')).getByText('Installed')).toBeDefined();
  });

  it('approves the scopes not yet approved and shows it Enabled', async () => {
    api.answers.set('POST /api/v1/plugins/cleaner/enable', {
      status: 200,
      body: installed(cleaner, { enabled: true, approvedScopes: cleaner.scopes }),
    });
    const user = show([installed(cleaner, { approvedScopes: ['documents:read'] })]);

    await pick(user, 'Cleaner', 'Turn on…');
    const approval = dialog('Turn on Cleaner?');
    expect(within(approval).queryByRole('region', { name: 'It can see' })).toBeNull();
    await user.click(within(approval).getByRole('button', { name: 'Approve and turn on' }));

    await waitFor(() => {
      expect(within(rowOf('Cleaner')).getByText('Enabled')).toBeDefined();
    });
    expect(api.sent).toEqual([
      {
        method: 'POST',
        path: '/api/v1/plugins/cleaner/enable',
        body: { approvedScopes: ['tags:write', 'trash:delete'] },
      },
    ]);
  });

  it('asks nothing new when turned back on with the scopes approved before', async () => {
    api.answers.set('POST /api/v1/plugins/hello/enable', {
      status: 200,
      body: installed(hello, { enabled: true, approvedScopes: ['documents:read'] }),
    });
    const user = show([installed(hello, { approvedScopes: ['documents:read'] })]);

    await pick(user, 'Hello', 'Turn on…');
    const approval = dialog('Turn on Hello?');
    expect(approval.textContent).toContain('You approved these before, so nothing new is asked');
    expect(listed(approval, 'It can see')).toEqual(['See and download documentsdocuments:read']);
    await user.click(within(approval).getByRole('button', { name: 'Approve and turn on' }));

    await waitFor(() => {
      expect(api.sent).toEqual([
        { method: 'POST', path: '/api/v1/plugins/hello/enable', body: { approvedScopes: [] } },
      ]);
    });
  });

  it('shows a failed turn-on step in the pop-up, leaving it off', async () => {
    const detail = 'Hello’s turn-on step failed: no network.';
    api.answers.set(
      'POST /api/v1/plugins/hello/enable',
      problem(422, 'plugin_step_failed', detail),
    );
    const user = show([installed(hello)]);

    await pick(user, 'Hello', 'Turn on…');
    await user.click(
      within(dialog('Turn on Hello?')).getByRole('button', { name: 'Approve and turn on' }),
    );

    const alert = await within(dialog('Turn on Hello?')).findByRole('alert');
    expect(alert.textContent).toBe(`Not turned on${detail}`);
    expect(within(rowOf('Hello')).getByText('Installed')).toBeDefined();
  });
});

describe('a plugin whose new version asks for more scopes ("Needs approval")', () => {
  // On, approved for what its old version asked; this version asks for two more.
  const needing = installed(cleaner, { enabled: true, approvedScopes: ['documents:read'] });

  it('shows "Needs approval" while on, and offers to approve the new scopes', async () => {
    const user = show([needing]);

    expect(within(rowOf('Cleaner')).getByText('Needs approval')).toBeDefined();
    expect(stepsIn(await openMenu(user, 'Cleaner'))).toEqual([
      'Approve new scopes…',
      'Turn off…',
      'Details',
    ]);
  });

  it('lists only the new scopes in the approval pop-up', async () => {
    const user = show([needing]);

    await pick(user, 'Cleaner', 'Approve new scopes…');

    const approval = dialog('Approve Cleaner’s new scopes?');
    expect(within(approval).queryByRole('region', { name: 'It can see' })).toBeNull();
    expect(listed(approval, 'It can change')).toEqual(['Make and change tagstags:write']);
    expect(
      within(approval).getByRole('region', { name: 'It can do what can’t be undone' }).textContent,
    ).toContain('trash:delete');
    expect(within(approval).getByRole('button', { name: 'Approve' })).toBeDefined();
  });

  it('saves nothing on Cancel, still needing approval', async () => {
    const user = show([needing]);

    await pick(user, 'Cleaner', 'Approve new scopes…');
    await user.click(
      within(dialog('Approve Cleaner’s new scopes?')).getByRole('button', { name: 'Cancel' }),
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(api.sent).toEqual([]);
    expect(within(rowOf('Cleaner')).getByText('Needs approval')).toBeDefined();
  });

  it('approves only the new scopes, clearing the state', async () => {
    api.answers.set('POST /api/v1/plugins/cleaner/approve-scopes', {
      status: 200,
      body: installed(cleaner, { enabled: true, approvedScopes: cleaner.scopes }),
    });
    const user = show([needing]);

    await pick(user, 'Cleaner', 'Approve new scopes…');
    await user.click(
      within(dialog('Approve Cleaner’s new scopes?')).getByRole('button', { name: 'Approve' }),
    );

    await waitFor(() => {
      expect(within(rowOf('Cleaner')).getByText('Enabled')).toBeDefined();
    });
    expect(api.sent).toEqual([
      {
        method: 'POST',
        path: '/api/v1/plugins/cleaner/approve-scopes',
        body: { approvedScopes: ['tags:write', 'trash:delete'] },
      },
    ]);
  });

  it('shows a refused approval in the pop-up', async () => {
    const detail = 'Someone else is changing this plugin, try again.';
    api.answers.set(
      'POST /api/v1/plugins/cleaner/approve-scopes',
      problem(409, 'plugin_change_in_progress', detail),
    );
    const user = show([needing]);

    await pick(user, 'Cleaner', 'Approve new scopes…');
    const approval = dialog('Approve Cleaner’s new scopes?');
    await user.click(within(approval).getByRole('button', { name: 'Approve' }));

    expect((await within(approval).findByRole('alert')).textContent).toBe(`Not approved${detail}`);
    expect(within(rowOf('Cleaner')).getByText('Needs approval')).toBeDefined();
  });
});

describe('turning a plugin off', () => {
  const on = installed(hello, { enabled: true, approvedScopes: ['documents:read'] });

  it('asks with a short confirm, then shows it Installed', async () => {
    api.answers.set('POST /api/v1/plugins/hello/disable', {
      status: 200,
      body: { plugin: installed(hello, { approvedScopes: ['documents:read'] }), warning: null },
    });
    const user = show([on]);

    await pick(user, 'Hello', 'Turn off…');
    await user.click(within(dialog('Turn off Hello?')).getByRole('button', { name: 'Turn off' }));

    await waitFor(() => {
      expect(within(rowOf('Hello')).getByText('Installed')).toBeDefined();
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('shows the clean-up warning when the answer carries it', async () => {
    const warning =
      'Turned off, but the plugin’s clean-up step failed: The worker isn’t answering.';
    api.answers.set('POST /api/v1/plugins/hello/disable', {
      status: 200,
      body: { plugin: installed(hello), warning },
    });
    const user = show([on]);

    await pick(user, 'Hello', 'Turn off…');
    await user.click(within(dialog('Turn off Hello?')).getByRole('button', { name: 'Turn off' }));

    const done = await screen.findByRole('dialog', { name: 'Hello is off' });
    expect(within(done).getByRole('alert').textContent).toBe(`Clean-up step failed${warning}`);
    expect(within(rowOf('Hello')).getByText('Installed')).toBeDefined();
    await user.click(within(done).getByRole('button', { name: 'Done' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });
});
