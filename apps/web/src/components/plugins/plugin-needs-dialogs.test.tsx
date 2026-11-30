// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { Plugin, PluginList } from '@/plugin-list';
import { PluginsSettings } from './plugins-settings';

// The three answers about plugins that need others (a refused turn-on, the turn-off warning and a
// refused uninstall), each a pop-up in the api's own words, linking to every plugin it names.

/** What the fake api is sent, and what it answers to each method and address. */
const api = vi.hoisted(() => ({
  sent: [] as { method: string; path: string; body?: unknown }[],
  answers: new Map<string, { status: number; body?: unknown }[]>(),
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
        // Each address answers its answers in turn, the last one again once they run out.
        const answers = api.answers.get(`${request.method} ${path}`) ?? [];
        const answer = (answers.length > 1 ? answers.shift() : answers[0]) ?? {
          status: 500,
          body: {},
        };
        return answer.body === undefined
          ? new Response(null, { status: answer.status })
          : Response.json(answer.body, { status: answer.status });
      },
    }),
}));

const ann = { id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c90', name: 'Ann Lee', deactivated: false };
const at = '2026-10-21T09:00:00.000Z';

/** Plugin `name` installed, on or off, needing nothing and needed by none unless told. */
const pluginOf = (
  name: string,
  displayName: string,
  enabled: boolean,
  fields: Partial<Plugin> = {},
): Plugin => ({
  name,
  displayName,
  description: null,
  version: '1.2.0',
  paperstack: '*',
  scopes: ['documents:read'],
  events: [],
  commands: [],
  official: 'no',
  settingsSection: null,
  adds: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  state: enabled ? 'enabled' : 'installed',
  runs: enabled,
  installed: {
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
  paperstackVersion: '0.9.0',
  plugins,
  unreadable: [],
  kept: [],
});

const problem = (code: string, detail: string, members: Record<string, unknown>) => ({
  status: 409,
  body: { type: 'about:blank', title: 'Refused', status: 409, code, detail, ...members },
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

async function pick(user: ReturnType<typeof userEvent.setup>, name: string, step: string) {
  await user.click(screen.getByRole('button', { name: `More for ${name}` }));
  await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: step }));
}

const rowOf = (name: string) =>
  screen.getAllByRole('row', { hidden: true }).find((row) => row.dataset.plugin === name) ??
  document.body;

const noPopUp = async () => {
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
  });
};

describe('turning on a plugin whose needed plugins aren’t running', () => {
  const ocr = pluginOf('ocr', 'OCR', false);
  const tagger = pluginOf('auto-tag', 'Auto-tag', true, { version: '1.0.3' });
  const ai = pluginOf('ai', 'AI', false, {
    scopes: ['documents:read', 'documents:write'],
    requires: [
      { name: 'ocr', displayName: 'OCR', range: '>=1.2.0' },
      { name: 'auto-tag', displayName: 'Auto-tag', range: '>=2.0.0' },
    ],
    unmetNeeds: [
      {
        name: 'ocr',
        displayName: 'OCR',
        range: '>=1.2.0',
        problem: 'off',
        version: '1.2.0',
        why: 'it is off',
      },
      {
        name: 'auto-tag',
        displayName: 'Auto-tag',
        range: '>=2.0.0',
        problem: 'wrong_version',
        version: '1.0.3',
        why: '1.0.3 is here',
      },
    ],
  });
  const detail =
    'AI can’t be turned on until it has OCR >=1.2.0 (it is off) and Auto-tag >=2.0.0 (1.0.3 is here).';
  const refused = problem('plugin_needs_plugins', detail, {
    needs: ai.unmetNeeds,
  });

  it('shows the api’s refusal word for word before any approval pop-up', async () => {
    api.answers.set('POST /api/v1/plugins/ai/enable', [refused]);
    const user = show([ocr, tagger, ai]);

    await pick(user, 'AI', 'Turn on…');

    const popUp = await screen.findByRole('dialog', { name: 'Not turned on' });
    expect(within(popUp).getByRole('paragraph').textContent).toBe(detail);
    expect(popUp.textContent).toBe(`Not turned on${detail}Done`);
    expect(screen.queryByRole('dialog', { name: 'Turn on AI?' })).toBeNull();
    expect(api.sent).toEqual([
      { method: 'POST', path: '/api/v1/plugins/ai/enable', body: { approvedScopes: [] } },
    ]);
  });

  it('links each named plugin, opening its details', async () => {
    api.answers.set('POST /api/v1/plugins/ai/enable', [refused]);
    const user = show([ocr, tagger, ai]);

    await pick(user, 'AI', 'Turn on…');
    const popUp = await screen.findByRole('dialog', { name: 'Not turned on' });
    expect(within(popUp).getByRole('link', { name: 'OCR' }).getAttribute('href')).toBe(
      '#plugin-ocr',
    );
    await user.click(within(popUp).getByRole('link', { name: 'Auto-tag' }));

    expect(await screen.findByRole('dialog', { name: 'Details for Auto-tag' })).toBeDefined();
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Not turned on' })).toBeNull();
    });
  });

  it('leaves a named plugin that isn’t listed as plain words', async () => {
    api.answers.set('POST /api/v1/plugins/ai/enable', [refused]);
    const user = show([ocr, ai]);

    await pick(user, 'AI', 'Turn on…');
    const popUp = await screen.findByRole('dialog', { name: 'Not turned on' });
    expect(
      within(popUp)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['OCR']);
    expect(within(popUp).getByRole('paragraph').textContent).toBe(detail);
  });

  it('changes nothing on Done', async () => {
    api.answers.set('POST /api/v1/plugins/ai/enable', [refused]);
    const user = show([ocr, tagger, ai]);

    await pick(user, 'AI', 'Turn on…');
    const popUp = await screen.findByRole('dialog', { name: 'Not turned on' });
    await user.click(within(popUp).getByRole('button', { name: 'Done' }));

    await noPopUp();
    expect(api.sent).toHaveLength(1);
    expect(within(rowOf('ai')).getByText('Installed')).toBeDefined();
  });

  it('opens the approval pop-up as usual once its needed plugins run meanwhile', async () => {
    api.answers.set('POST /api/v1/plugins/ai/enable', [
      {
        status: 422,
        body: {
          code: 'plugin_scopes_not_approved',
          detail: 'Turning AI on needs the approval of documents:read, documents:write.',
        },
      },
    ]);
    const user = show([ocr, tagger, ai]);

    await pick(user, 'AI', 'Turn on…');

    expect(await screen.findByRole('dialog', { name: 'Turn on AI?' })).toBeDefined();
  });

  it('shows the refusal in its own pop-up when it comes after the approval pop-up', async () => {
    api.answers.set('POST /api/v1/plugins/ai/enable', [refused]);
    // Listed as needing nothing: its needed plugin went off since the list was loaded.
    const user = show([ocr, tagger, { ...ai, unmetNeeds: [] }]);

    await pick(user, 'AI', 'Turn on…');
    const approval = screen.getByRole('dialog', { name: 'Turn on AI?' });
    await user.click(within(approval).getByRole('button', { name: 'Approve and turn on' }));

    const popUp = await screen.findByRole('dialog', { name: 'Not turned on' });
    expect(within(popUp).getByRole('paragraph').textContent).toBe(detail);
    expect(within(popUp).getAllByRole('link')).toHaveLength(2);
  });
});

it('links a needed plugin where the sentence names it, not inside the name of the plugin it is about', async () => {
  const ocr = pluginOf('ocr', 'OCR', false);
  const plus = pluginOf('ocr-plus', 'OCR Plus', false, {
    unmetNeeds: [
      {
        name: 'ocr',
        displayName: 'OCR',
        range: '>=1.0.0',
        problem: 'off',
        version: '1.2.0',
        why: 'it is off',
      },
    ],
  });
  const detail = 'OCR Plus can’t be turned on until it has OCR >=1.0.0 (it is off).';
  api.answers.set('POST /api/v1/plugins/ocr-plus/enable', [
    problem('plugin_needs_plugins', detail, { needs: plus.unmetNeeds }),
  ]);
  const user = show([ocr, plus]);

  await pick(user, 'OCR Plus', 'Turn on…');

  const sentence = within(await screen.findByRole('dialog', { name: 'Not turned on' })).getByRole(
    'paragraph',
  );
  expect(sentence.textContent).toBe(detail);
  expect(within(sentence).getByRole('link', { name: 'OCR' }).previousSibling?.textContent).toBe(
    'OCR Plus can’t be turned on until it has ',
  );
});

describe('turning off a plugin that running plugins need', () => {
  const neededBy = [
    { name: 'ai', displayName: 'AI', enabled: true },
    { name: 'summaries', displayName: 'Summaries', enabled: true },
  ];
  const ocr = pluginOf('ocr', 'OCR', true, { neededBy });
  const ai = pluginOf('ai', 'AI', true);
  const summaries = pluginOf('summaries', 'Summaries', true);
  const detail = 'Turning OCR off also holds off AI and Summaries, which need it.';
  const warned = problem('plugin_is_needed', detail, {
    dependents: [
      { name: 'ai', displayName: 'AI' },
      { name: 'summaries', displayName: 'Summaries' },
    ],
  });
  const off = { status: 200, body: { plugin: pluginOf('ocr', 'OCR', false), warning: null } };

  async function turnOff(user: ReturnType<typeof userEvent.setup>) {
    await pick(user, 'OCR', 'Turn off…');
    await user.click(
      within(screen.getByRole('dialog', { name: 'Turn off OCR?' })).getByRole('button', {
        name: 'Turn off',
      }),
    );
  }

  async function warn(user: ReturnType<typeof userEvent.setup>) {
    await turnOff(user);
    return screen.findByRole('dialog', {
      name: (_, element) => element.textContent.includes(detail),
    });
  }

  it('warns in the api’s words, linking to every plugin it would hold off', async () => {
    api.answers.set('POST /api/v1/plugins/ocr/disable', [warned]);
    const user = show([ocr, ai, summaries]);

    const popUp = await warn(user);

    expect(within(popUp).getByRole('paragraph').textContent).toBe(detail);
    expect(popUp.textContent).toBe(`Turn off OCR?${detail}CancelTurn off and hold them off`);
    expect(
      within(popUp)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['AI', 'Summaries']);
  });

  it('turns it off holding them off once confirmed', async () => {
    api.answers.set('POST /api/v1/plugins/ocr/disable', [warned, off]);
    const user = show([ocr, ai, summaries]);

    const popUp = await warn(user);
    await user.click(within(popUp).getByRole('button', { name: 'Turn off and hold them off' }));

    await noPopUp();
    expect(api.sent).toEqual([
      { method: 'POST', path: '/api/v1/plugins/ocr/disable' },
      { method: 'POST', path: '/api/v1/plugins/ocr/disable', body: { holdOffDependents: true } },
    ]);
    expect(within(rowOf('ocr')).getByText('Installed')).toBeDefined();
  });

  it('sends nothing more on Cancel, leaving it on', async () => {
    api.answers.set('POST /api/v1/plugins/ocr/disable', [warned, off]);
    const user = show([ocr, ai, summaries]);

    const popUp = await warn(user);
    await user.click(within(popUp).getByRole('button', { name: 'Cancel' }));

    await noPopUp();
    expect(api.sent).toHaveLength(1);
    expect(within(rowOf('ocr')).getByText('Enabled')).toBeDefined();
  });

  it('turns off in one step when no running plugin needs it', async () => {
    api.answers.set('POST /api/v1/plugins/ocr/disable', [off]);
    const user = show([{ ...ocr, neededBy: [] }]);

    await turnOff(user);

    await noPopUp();
    expect(api.sent).toEqual([{ method: 'POST', path: '/api/v1/plugins/ocr/disable' }]);
  });
});

describe('uninstalling a plugin that installed plugins need', () => {
  const ocr = pluginOf('ocr', 'OCR', false, {
    neededBy: [{ name: 'ai', displayName: 'AI', enabled: false }],
  });
  const ai = pluginOf('ai', 'AI', false);
  const detail =
    'OCR can’t be uninstalled while AI, which needs it, is installed. Uninstall it first.';

  it('shows the api’s refusal word for word, linking to the plugin that needs it', async () => {
    api.answers.set('DELETE /api/v1/plugins/ocr', [
      problem('plugin_has_dependents', detail, { dependents: [{ name: 'ai', displayName: 'AI' }] }),
    ]);
    const user = show([ocr, ai]);

    await pick(user, 'OCR', 'Uninstall…');
    const asking = await screen.findByRole('dialog', { name: /Uninstall OCR/ });
    await user.click(within(asking).getByRole('button', { name: /^Uninstall/ }));

    const popUp = await screen.findByRole('dialog', { name: 'Not uninstalled' });
    expect(popUp.textContent).toBe(`Not uninstalled${detail}Done`);
    expect(within(popUp).getByRole('link', { name: 'AI' })).toBeDefined();
    await user.click(within(popUp).getByRole('button', { name: 'Done' }));

    await noPopUp();
    expect(api.sent.filter(({ method }) => method !== 'GET')).toHaveLength(1);
    expect(within(rowOf('ocr')).getByText('Installed')).toBeDefined();
  });
});
