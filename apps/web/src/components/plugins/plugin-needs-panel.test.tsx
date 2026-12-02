// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { Plugin, PluginList } from '@/plugin-list';
import { PluginPage } from './plugin-page';
import { PluginsSettings } from './plugins-settings';

/** What the fake api is sent, and what it answers to each method and address. */
const api = vi.hoisted(() => ({
  sent: [] as { method: string; path: string; body?: unknown }[],
  answers: new Map<string, { status: number; body?: unknown }>(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined, replace: () => undefined }),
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

const base: Plugin = {
  name: 'hello',
  displayName: 'Hello',
  description: 'Says hello in the worker’s log.',
  version: '1.0.0',
  paperstack: '>=0.2.0 <1.0.0',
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

/** `plugin` installed at its own version, on or off. */
const installed = (plugin: Plugin, enabled: boolean): Plugin => ({
  ...plugin,
  state: enabled ? 'enabled' : 'installed',
  runs: enabled,
  installed: {
    ...saved,
    version: plugin.version,
    enabled,
    ...(enabled && { switchedAt: at, switchedBy: ann, approvedAt: at, approvedBy: ann }),
  },
});

const named = (name: string, displayName: string, version: string): Plugin => ({
  ...base,
  name,
  displayName,
  description: null,
  version,
});

// AI needs five plugins, each standing differently: OCR is on, Image tools isn't installed, Face
// blur is off, Auto-tag's folder is gone, and Redactor is too old.
const need = (name: string, displayName: string, range: string) => ({ name, displayName, range });
const unmet = (
  name: string,
  displayName: string,
  range: string,
  problem: Plugin['unmetNeeds'][number]['problem'],
  why: string,
  version = '',
) => ({ name, displayName, range, problem, version, why });

const ocr = installed(named('ocr', 'OCR', '1.3.0'), true);
const imageTools = named('image-tools', 'Image tools', '2.0.0');
const faceBlur = installed(named('face-blur', 'Face blur', '1.1.0'), false);
const redactor = installed(named('redactor', 'Redactor', '1.0.0'), true);
const ai: Plugin = {
  ...installed(named('ai', 'AI', '0.5.0'), false),
  requires: [
    need('ocr', 'OCR', '>=1.2.0'),
    need('image-tools', 'Image tools', '^2.0.0'),
    need('face-blur', 'Face blur', '>=1.0.0'),
    need('auto-tag', 'Auto-tag', '>=1.0.0'),
    need('redactor', 'Redactor', '>=1.2.0'),
  ],
  unmetNeeds: [
    unmet('auto-tag', 'Auto-tag', '>=1.0.0', 'missing', 'it isn’t in the plugins folder'),
    unmet('redactor', 'Redactor', '>=1.2.0', 'wrong_version', '1.0.0 is here', '1.0.0'),
    unmet('image-tools', 'Image tools', '^2.0.0', 'not_installed', 'it isn’t installed'),
    unmet('face-blur', 'Face blur', '>=1.0.0', 'off', 'it is off'),
  ],
};
// What needs OCR: AI (off) and Summaries (on).
const summaries: Plugin = {
  ...installed(named('summaries', 'Summaries', '1.4.0'), true),
  requires: [need('ocr', 'OCR', '>=1.0.0')],
};
const ocrNeeded: Plugin = {
  ...ocr,
  neededBy: [
    { name: 'ai', displayName: 'AI', enabled: false },
    { name: 'summaries', displayName: 'Summaries', enabled: true },
  ],
};

const listOf = (plugins: Plugin[]): PluginList => ({
  paperstackVersion: '0.9.0',
  plugins,
  unreadable: [],
  kept: [],
});

const everyone = [ai, ocrNeeded, imageTools, faceBlur, redactor, summaries];

beforeEach(() => {
  api.sent = [];
  api.answers.clear();
});

afterEach(cleanup);

/** Settings → Plugins with `plugins`, the details of `opened` open in the panel. */
async function openDetails(plugins: Plugin[], opened: string) {
  const user = userEvent.setup();
  render(<PluginsSettings mayRunCommands list={listOf(plugins)} />);
  const row = screen.getAllByRole('row').find((shown) => shown.dataset.plugin === opened);
  if (!row) throw new Error(`No row for ${opened}`);
  await user.click(row);
  return user;
}

const panel = () => screen.getByRole('dialog', { name: /^Details for/ });

/** The plugin names in fact `fact` of the panel, each with its state pill: "OCR: On · 1.3.0". */
const factLines = (fact: string) =>
  within(within(panel()).getByRole('list', { name: fact }))
    .getAllByRole('listitem')
    .map((item) => {
      const [name, pill] = [item.querySelector('button, [data-name]'), item.lastElementChild];
      return `${name?.textContent ?? ''}: ${pill?.textContent ?? ''}`;
    });

describe("a plugin's Requires and Needed by lines in its details", () => {
  it('list each needed plugin with the versions that will do and a pill saying where it stands', async () => {
    await openDetails(everyone, 'ai');

    expect(factLines('Requires')).toEqual([
      'OCR: On · 1.3.0',
      'Image tools: Not installed',
      'Face blur: Off',
      'Auto-tag: Not in folder',
      'Redactor: 1.0.0 is here',
    ]);
    expect(within(panel()).getByRole('list', { name: 'Requires' }).textContent).toContain(
      'OCR>=1.2.0',
    );
  });

  it('list the installed plugins that need it, on or off', async () => {
    await openDetails(everyone, 'ocr');

    expect(factLines('Needed by')).toEqual(['AI: Off', 'Summaries: On · 1.4.0']);
  });

  it('link each plugin named to its own details', async () => {
    const user = await openDetails(everyone, 'ai');

    await user.click(
      within(within(panel()).getByRole('list', { name: 'Requires' })).getByRole('button', {
        name: 'OCR',
      }),
    );

    expect(panel().getAttribute('aria-label')).toBe('Details for OCR');
    await user.click(
      within(within(panel()).getByRole('list', { name: 'Needed by' })).getByRole('button', {
        name: 'Summaries',
      }),
    );
    expect(panel().getAttribute('aria-label')).toBe('Details for Summaries');
  });

  it('name a needed plugin that is not in the plugins folder without a link', async () => {
    await openDetails(everyone, 'ai');

    const requires = within(within(panel()).getByRole('list', { name: 'Requires' }));
    expect(requires.queryByRole('button', { name: 'Auto-tag' })).toBeNull();
    expect(requires.getByText('Auto-tag')).toBeDefined();
  });

  it('show a plugin that needs nothing and nothing needs as before', async () => {
    await openDetails([imageTools], 'image-tools');

    expect(within(panel()).queryByRole('list', { name: 'Requires' })).toBeNull();
    expect(within(panel()).queryByRole('list', { name: 'Needed by' })).toBeNull();
    expect(within(panel()).queryByRole('region', { name: 'Ready to run?' })).toBeNull();
  });
});

/** The "Ready to run?" checklist on the Overview of a plugin’s page. */
const checklist = () => within(screen.getByRole('region', { name: 'Ready to run?' }));

/** The page of plugin `name` among `plugins`. */
function showPage(plugins: Plugin[], name: string) {
  const user = userEvent.setup();
  render(<PluginPage mayRunCommands list={listOf(plugins)} name={name} />);
  return user;
}

/** Each line of the checklist: met or not, then its text. */
const checks = () =>
  checklist()
    .getAllByRole('listitem')
    .map(
      (item) =>
        `${within(item).getByRole('img').getAttribute('aria-label') ?? ''}: ${item.textContent}`,
    );

const dialog = (name: string) => screen.getByRole('dialog', { name });

const posted = () => api.sent.filter(({ method }) => method === 'POST');

describe('the "Ready to run?" checklist on a plugin’s page', () => {
  it('ticks each need met and crosses each one not, saying what to do about it', () => {
    showPage(everyone, 'ai');

    expect(checklist().getByRole('heading').textContent).toBe('Ready to run?1 of 5 ready');
    expect(checks()).toEqual([
      'Met: OCR >=1.2.0On · 1.3.0',
      'Not met: Image tools ^2.0.0Not installed yet.Install Image tools',
      'Not met: Face blur >=1.0.0Installed but off.Turn on Face blur',
      'Not met: Auto-tag >=1.0.0Not in the plugins folder. Add Auto-tag there, then restart PaperStack.',
      'Not met: Redactor >=1.2.0' +
        '1.0.0 is here. Put a version that fits >=1.2.0 in the plugins folder, then restart PaperStack.',
    ]);
  });

  it('offers no button where the page can’t fix the need', () => {
    showPage(everyone, 'ai');

    const buttons = checklist()
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(buttons).toEqual(['Install Image tools', 'Turn on Face blur']);
  });

  it('installs the needed plugin through the normal install pop-up, then shows what is left', async () => {
    const imageToolsIn: Plugin = {
      ...installed(imageTools, false),
      neededBy: [{ name: 'ai', displayName: 'AI', enabled: false }],
    };
    const aiAfter: Plugin = {
      ...ai,
      unmetNeeds: ai.unmetNeeds.map((need) =>
        need.name === 'image-tools'
          ? { ...need, problem: 'off', version: '2.0.0', why: 'it is off' }
          : need,
      ),
    };
    api.answers.set('POST /api/v1/plugins/image-tools/install', {
      status: 200,
      body: imageToolsIn,
    });
    api.answers.set('GET /api/v1/plugins', {
      status: 200,
      body: listOf([aiAfter, ocrNeeded, imageToolsIn, faceBlur, redactor, summaries]),
    });
    const user = showPage(everyone, 'ai');

    await user.click(checklist().getByRole('button', { name: 'Install Image tools' }));
    await user.click(
      within(dialog('Install Image tools?')).getByRole('button', { name: 'Install' }),
    );

    expect(await checklist().findByRole('button', { name: 'Turn on Image tools' })).toBeDefined();
    expect(posted()).toEqual([{ method: 'POST', path: '/api/v1/plugins/image-tools/install' }]);
  });

  it('turns the needed plugin on through the normal approval pop-up', async () => {
    const faceBlurAsking: Plugin = { ...faceBlur, scopes: ['documents:read'] };
    api.answers.set('POST /api/v1/plugins/face-blur/enable', {
      status: 200,
      body: installed(faceBlurAsking, true),
    });
    const user = showPage([ai, ocrNeeded, imageTools, faceBlurAsking, redactor, summaries], 'ai');

    await user.click(checklist().getByRole('button', { name: 'Turn on Face blur' }));
    const approval = dialog('Turn on Face blur?');
    expect(approval.textContent).toContain('See and download documents');
    await user.click(within(approval).getByRole('button', { name: 'Approve and turn on' }));

    await waitFor(() => {
      expect(posted()).toEqual([
        {
          method: 'POST',
          path: '/api/v1/plugins/face-blur/enable',
          body: { approvedScopes: ['documents:read'] },
        },
      ]);
    });
  });

  it('says a held-off plugin comes back by itself once every need is met', () => {
    const waiting: Plugin = { ...installed(ai, true), unmetNeeds: ai.unmetNeeds };
    showPage([waiting, ocrNeeded, imageTools, faceBlur, redactor, summaries], 'ai');

    expect(screen.getByRole('region', { name: 'Ready to run?' }).textContent).toContain(
      'It is on but held off, and comes back by itself once everything above is ticked.',
    );
  });

  it('ticks every need of a plugin whose needs are all met', () => {
    showPage(everyone, 'summaries');

    expect(checklist().getByRole('heading').textContent).toBe('Ready to run?1 of 1 ready');
    expect(checks()).toEqual(['Met: OCR >=1.0.0On · 1.3.0']);
  });
});
