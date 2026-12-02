// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { Plugin, PluginList } from '@/plugin-list';
import { admin, autoTag, fileAddress } from '@/testing/auto-tag-plugin';
import { PluginPage } from './plugin-page';
import { PluginFileLoading } from './plugin-sections';

// A plugin's own page under Settings › Plugins: its header with the next-step button and ⋯ menu,
// and its Overview, Settings, Commands & jobs and Scopes & events tabs.

/** What the fake api is sent, what it answers to each method and address, and where the page went. */
const api = vi.hoisted(() => ({
  sent: [] as { method: string; path: string; body?: unknown }[],
  answers: new Map<string, { status: number; body?: unknown }>(),
  pushed: [] as string[],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: () => undefined,
    push: (address: string) => api.pushed.push(address),
    replace: () => undefined,
  }),
  usePathname: () => '/settings/plugins/ocr',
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
  scopes: ['documents:read'],
  events: [],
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
          approvedScopes: enabled ? ['documents:read'] : [],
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

beforeEach(() => {
  api.sent = [];
  api.answers.clear();
  api.pushed = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The page of plugin `name` among `plugins`. */
function show(plugins: Plugin[], name: string) {
  const user = userEvent.setup();
  render(<PluginPage mayRunCommands list={listOf(plugins)} name={name} />);
  return user;
}

const header = (name: string) => within(screen.getByRole('banner', { name }));

async function pickTab(user: ReturnType<typeof userEvent.setup>, tab: string) {
  await user.click(screen.getByRole('tab', { name: tab }));
  return within(screen.getByRole('tabpanel', { name: tab }));
}

describe('the next-step button', () => {
  it('installs a plugin that isn’t installed through the Install pop-up, then offers Turn on', async () => {
    api.answers.set('POST /api/v1/plugins/ocr/install', {
      status: 200,
      body: pluginOf('ocr', 'OCR', false),
    });
    const user = show([pluginOf('ocr', 'OCR', null)], 'ocr');

    await user.click(header('OCR').getByRole('button', { name: 'Install' }));
    const popUp = await screen.findByRole('dialog', { name: 'Install OCR?' });
    await user.click(within(popUp).getByRole('button', { name: 'Install' }));

    expect(await header('OCR').findByRole('button', { name: 'Turn on' })).toBeDefined();
    expect(header('OCR').getByText('Installed')).toBeDefined();
    expect(api.sent.filter(({ method }) => method === 'POST')).toEqual([
      { method: 'POST', path: '/api/v1/plugins/ocr/install' },
    ]);
  });

  it('turns an installed plugin on through the approval pop-up, then offers Turn off', async () => {
    api.answers.set('POST /api/v1/plugins/ocr/enable', {
      status: 200,
      body: pluginOf('ocr', 'OCR', true),
    });
    const user = show([pluginOf('ocr', 'OCR', false)], 'ocr');

    await user.click(header('OCR').getByRole('button', { name: 'Turn on' }));
    const popUp = await screen.findByRole('dialog', { name: 'Turn on OCR?' });
    await user.click(within(popUp).getByRole('button', { name: 'Approve and turn on' }));

    expect(await header('OCR').findByRole('button', { name: 'Turn off' })).toBeDefined();
    expect(api.sent.find(({ method }) => method === 'POST')).toEqual({
      method: 'POST',
      path: '/api/v1/plugins/ocr/enable',
      body: { approvedScopes: ['documents:read'] },
    });
  });

  it('turns a plugin that is on off through the Turn off pop-up', async () => {
    api.answers.set('POST /api/v1/plugins/ocr/disable', {
      status: 200,
      body: { plugin: pluginOf('ocr', 'OCR', false), warning: null },
    });
    const user = show([pluginOf('ocr', 'OCR', true)], 'ocr');

    await user.click(header('OCR').getByRole('button', { name: 'Turn off' }));
    const popUp = await screen.findByRole('dialog', { name: 'Turn off OCR?' });
    await user.click(within(popUp).getByRole('button', { name: 'Turn off' }));

    expect(await header('OCR').findByRole('button', { name: 'Turn on' })).toBeDefined();
  });

  it.each([
    ['doesn’t fit', pluginOf('ocr', 'OCR', null, { state: 'doesnt_fit' })],
    ['is off with its folder missing', pluginOf('ocr', 'OCR', false, { state: 'missing' })],
  ])('shows none for a plugin that %s', (_, plugin) => {
    show([plugin], 'ocr');

    expect(
      header('OCR')
        .queryAllByRole('button')
        .map((button) => button.textContent),
    ).not.toEqual(expect.arrayContaining(['Install', 'Turn on', 'Turn off']));
  });

  it('shows the api’s refusal naming a needed plugin, whose link opens its page', async () => {
    const ocr = pluginOf('ocr', 'OCR', false);
    const unmetNeeds = [
      {
        name: 'ocr',
        displayName: 'OCR',
        range: '>=1.2.0',
        problem: 'off' as const,
        version: '1.2.0',
        why: 'it is off',
      },
    ];
    const ai = pluginOf('ai', 'AI', false, {
      requires: [{ name: 'ocr', displayName: 'OCR', range: '>=1.2.0' }],
      unmetNeeds,
    });
    const detail = 'AI can’t be turned on until it has OCR >=1.2.0 (it is off).';
    api.answers.set('POST /api/v1/plugins/ai/enable', {
      status: 409,
      body: { status: 409, code: 'plugin_needs_plugins', detail, needs: unmetNeeds },
    });
    const user = show([ocr, ai], 'ai');

    await user.click(header('AI').getByRole('button', { name: 'Turn on' }));
    const popUp = await screen.findByRole('dialog', { name: 'Not turned on' });
    expect(within(popUp).getByRole('paragraph').textContent).toBe(detail);
    await user.click(within(popUp).getByRole('link', { name: 'OCR' }));

    expect(api.pushed).toEqual(['/settings/plugins/ocr']);
  });

  it('opens the Settings tab with the empty settings marked when turning on is refused for them', async () => {
    api.answers.set('POST /api/v1/plugins/ocr/enable', {
      status: 409,
      body: { status: 409, code: 'plugin_needs_settings', detail: 'Fill in.', settings: ['key'] },
    });
    api.answers.set('GET /api/v1/plugins/ocr/settings', {
      status: 200,
      body: {
        missingRequired: ['key'],
        settings: [{ key: 'key', type: 'secret', label: 'Key', help: null, required: true }].map(
          (setting) => ({ ...setting, state: 'notSet', setAt: null, setBy: null }),
        ),
      },
    });
    const user = show([pluginOf('ocr', 'OCR', false)], 'ocr');

    await user.click(header('OCR').getByRole('button', { name: 'Turn on' }));
    const popUp = await screen.findByRole('dialog', { name: 'Turn on OCR?' });
    await user.click(within(popUp).getByRole('button', { name: 'Approve and turn on' }));

    const settings = within(await screen.findByRole('tabpanel', { name: 'Settings' }));
    expect(await settings.findByTestId('needed-key')).toBeDefined();
    expect(screen.getByRole('tab', { name: 'Settings' }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });
});

describe('the ⋯ menu', () => {
  it('holds every step its state allows, Uninstall among them, and no Details', async () => {
    const user = show([pluginOf('ocr', 'OCR', false)], 'ocr');

    await user.click(header('OCR').getByRole('button', { name: 'More for OCR' }));

    const items = within(await screen.findByRole('menu')).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Turn on…', 'Uninstall…']);
    expect(header('OCR').queryByRole('button', { name: /Uninstall/ })).toBeNull();
  });
});

describe('the Overview tab', () => {
  it('links the plugins it needs and that need it to their pages', () => {
    const ocr = pluginOf('ocr', 'OCR', true, {
      neededBy: [{ name: 'ai', displayName: 'AI', enabled: true }],
      description: 'Reads the words in scans.',
    });
    const ai = pluginOf('ai', 'AI', true, {
      requires: [{ name: 'ocr', displayName: 'OCR', range: '>=1.2.0' }],
    });
    show([ocr, ai], 'ocr');

    const overview = within(screen.getByRole('tabpanel', { name: 'Overview' }));
    expect(overview.getByText('Reads the words in scans.')).toBeDefined();
    expect(overview.getByRole('link', { name: 'AI' }).getAttribute('href')).toBe(
      '/settings/plugins/ai',
    );
    cleanup();
    show([ocr, ai], 'ai');

    const needs = within(screen.getByRole('tabpanel', { name: 'Overview' }));
    expect(
      needs.getAllByRole('link', { name: /OCR/ }).map((link) => link.getAttribute('href')),
    ).toEqual(['/settings/plugins/ocr', '/settings/plugins/ocr']);
    expect(needs.getByRole('region', { name: 'Ready to run?' })).toBeDefined();
  });

  it('shows its problems and its facts with the data it keeps', async () => {
    api.answers.set('GET /api/v1/plugins/ocr/data', {
      status: 200,
      body: { bytes: 2048, tables: [] },
    });
    show([pluginOf('ocr', 'OCR', false, { problems: ['Its folder is gone.'] })], 'ocr');

    const overview = within(screen.getByRole('tabpanel', { name: 'Overview' }));
    expect(overview.getByRole('region', { name: 'Problems' }).textContent).toBe(
      'ProblemsIts folder is gone.',
    );
    expect(overview.getByText('Data it keeps')).toBeDefined();
    await waitFor(() => {
      expect(api.sent).toContainEqual({ method: 'GET', path: '/api/v1/plugins/ocr/data' });
    });
  });
});

describe('the other tabs', () => {
  it('shows the settings form once installed, on the Settings tab', async () => {
    api.answers.set('GET /api/v1/plugins/ocr/settings', {
      status: 200,
      body: {
        missingRequired: [],
        settings: [{ key: 'key', type: 'secret', label: 'Key', help: null, required: false }].map(
          (setting) => ({ ...setting, state: 'notSet', setAt: null, setBy: null }),
        ),
      },
    });
    const user = show([pluginOf('ocr', 'OCR', true)], 'ocr');

    const settings = await pickTab(user, 'Settings');

    expect(await settings.findByRole('form', { name: 'OCR settings' })).toBeDefined();
  });

  it('draws its settings section under the form, for the person looking', async () => {
    api.answers.set('GET /api/v1/plugins/auto-tag/settings', {
      status: 200,
      body: { missingRequired: [], settings: [] },
    });
    api.answers.set('POST /api/v1/plugin-calls/auto-tag/rules', {
      status: 200,
      body: { answer: {} },
    });
    const Rules = ({ person }: { person: { name: string } }) => <p>Rules for {person.name}</p>;
    const load = vi.fn(() => Promise.resolve({ default: { settingsSections: { rules: Rules } } }));
    const user = userEvent.setup();
    render(
      <PluginFileLoading value={load}>
        <PluginPage mayRunCommands list={listOf([autoTag()])} name="auto-tag" person={admin} />
      </PluginFileLoading>,
    );

    const settings = await pickTab(user, 'Settings');

    const section = await settings.findByRole('region', { name: 'Auto-tag rules' });
    expect(await within(section).findByText('Rules for Omar Ali')).toBeDefined();
    expect(load).toHaveBeenCalledWith(fileAddress);
  });

  it('shows its commands on the Commands & jobs tab, and says when it has none', async () => {
    const command = { key: 'read', label: 'Read all', description: 'Reads.', confirm: null };
    api.answers.set('GET /api/v1/plugins/ocr/runs', {
      status: 200,
      body: { liveRuns: [], pastRuns: [], eventRunDays: [], commandRuns: [] },
    });
    const user = show([pluginOf('ocr', 'OCR', true, { commands: [command] })], 'ocr');

    const work = await pickTab(user, 'Commands & jobs');

    expect(work.getByRole('region', { name: 'Commands' })).toBeDefined();
    expect(work.getByRole('button', { name: /Read all/ })).toBeDefined();
    cleanup();
    const again = show([pluginOf('ocr', 'OCR', null)], 'ocr');
    const none = await pickTab(again, 'Commands & jobs');
    expect(none.getByText('OCR has no commands, and no job runs yet.')).toBeDefined();
  });

  it('shows the scopes in plain words, the strong ones marked, and the events it hears', async () => {
    const user = show(
      [
        pluginOf('ocr', 'OCR', true, {
          scopes: ['documents:read', 'documents:write'],
          events: ['document.version.created'],
        }),
      ],
      'ocr',
    );

    const scopes = await pickTab(user, 'Scopes & events');

    const asked = within(scopes.getByRole('region', { name: 'Scopes asked for' }));
    expect(asked.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'See and download documentsdocuments:read',
      'Upload, change and delete documentsdocuments:writeStrong',
    ]);
    expect(scopes.getByRole('region', { name: 'Events it hears' }).textContent).toBe(
      'Events it hearsdocument.version.created',
    );
  });
});

describe('an address naming a tab', () => {
  it('opens the Settings tab with the settings it names marked', async () => {
    api.answers.set('GET /api/v1/plugins/ocr/settings', {
      status: 200,
      body: {
        missingRequired: ['key'],
        settings: [{ key: 'key', type: 'secret', label: 'Key', help: null, required: true }].map(
          (setting) => ({ ...setting, state: 'notSet', setAt: null, setBy: null }),
        ),
      },
    });
    render(
      <PluginPage
        mayRunCommands
        list={listOf([pluginOf('ocr', 'OCR', true)])}
        name="ocr"
        tab="settings"
        needed={['key']}
      />,
    );

    const settings = within(screen.getByRole('tabpanel', { name: 'Settings' }));
    expect(await settings.findByTestId('needed-key')).toBeDefined();
  });

  it('opens the Commands & jobs tab', () => {
    api.answers.set('GET /api/v1/plugins/ocr/runs', {
      status: 200,
      body: { liveRuns: [], pastRuns: [], eventRunDays: [], commandRuns: [] },
    });
    render(
      <PluginPage
        mayRunCommands
        list={listOf([pluginOf('ocr', 'OCR', true)])}
        name="ocr"
        tab="jobs"
      />,
    );

    expect(screen.getByRole('tabpanel', { name: 'Commands & jobs' })).toBeDefined();
  });

  it('opens on Overview when the tab it names isn’t shown', () => {
    render(
      <PluginPage
        mayRunCommands
        list={listOf([pluginOf('ocr', 'OCR', null)])}
        name="ocr"
        tab="settings"
      />,
    );

    expect(screen.getByRole('tabpanel', { name: 'Overview' })).toBeDefined();
  });
});
