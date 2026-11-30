// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Plugin } from '@/plugin-list';
import { PluginTable } from './plugin-table';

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

const tooNew: Plugin = {
  name: 'too-new',
  displayName: 'Too New',
  description: 'Tags new documents.',
  version: '2.0.0',
  paperstack: '^1.2.0',
  scopes: ['documents:read', 'trash:delete'],
  events: ['document.created', 'version.created'],
  commands: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'no',
  settingsSection: null,
  adds: [],
  state: 'doesnt_fit',
  runs: false,
  installed: null,
  problems: ['It needs PaperStack ^1.2.0, and this is 0.9.0.'],
};

afterEach(cleanup);

const rowOf = (name: string) =>
  screen.getAllByRole('row').find((row) => row.textContent.includes(name)) ?? document.body;

const panel = () => screen.getByRole('dialog', { name: /^Details for/ });

describe('the state pill on Settings → Plugins', () => {
  const ann = { id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c90', name: 'Ann Lee', deactivated: false };
  const saved: NonNullable<Plugin['installed']> = {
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
  };
  const installed: Plugin = { ...hello, state: 'installed', installed: saved };

  it('shows an installed plugin, off, as Installed', () => {
    render(<PluginTable mayRunCommands plugins={[installed]} onStep={vi.fn()} />);

    expect(within(rowOf('Hello')).getByText('Installed')).toBeDefined();
  });

  it('shows a plugin that is on as Enabled', () => {
    const at = '2026-10-21T09:05:00.000Z';
    const enabled: Plugin = {
      ...installed,
      state: 'enabled',
      installed: {
        ...saved,
        enabled: true,
        switchedAt: at,
        switchedBy: ann,
        approvedScopes: ['documents:read'],
        approvedAt: at,
        approvedBy: ann,
      },
    };
    render(<PluginTable mayRunCommands plugins={[enabled]} onStep={vi.fn()} />);

    expect(within(rowOf('Hello')).getByText('Enabled')).toBeDefined();
  });

  it.each([
    ['missing', 'Missing'],
    ['cant_be_read', 'Can’t be read'],
  ] as const)('shows a held-off plugin whose folder is %s as %s', (state, pill) => {
    const heldOff: Plugin = {
      ...installed,
      description: null,
      paperstack: null,
      scopes: [],
      state,
      problems: ['Its folder is missing from the plugins folder'],
    };
    render(<PluginTable mayRunCommands plugins={[heldOff]} onStep={vi.fn()} />);

    expect(within(rowOf('Hello')).getByText(pill)).toBeDefined();
  });
});

describe("a plugin's details on Settings → Plugins", () => {
  it('open at once for a plugin opened from the start, as a link from Settings → System does', () => {
    render(
      <PluginTable
        mayRunCommands
        plugins={[hello, tooNew]}
        opening={{ name: 'too-new', needed: [], count: 0 }}
        onStep={vi.fn()}
      />,
    );

    expect(panel().getAttribute('aria-label')).toBe('Details for Too New');
  });

  it('open in the floating panel from the right when its row is clicked', async () => {
    const user = userEvent.setup();
    render(<PluginTable mayRunCommands plugins={[hello, tooNew]} onStep={vi.fn()} />);

    await user.click(rowOf('Too New'));

    const details = panel();
    expect(details.getAttribute('aria-label')).toBe('Details for Too New');
    expect(details.textContent).toContain('Tags new documents.');
    expect(within(details).getByText('Version').nextSibling?.textContent).toBe('2.0.0');
    expect(within(details).getByText('Fits PaperStack').nextSibling?.textContent).toBe('^1.2.0');
    expect(within(details).getByText('Doesn’t fit')).toBeDefined();
    expect(
      within(within(details).getByRole('region', { name: 'Problems' })).getByText(
        'It needs PaperStack ^1.2.0, and this is 0.9.0.',
      ),
    ).toBeDefined();
    const scopes = within(details).getByRole('region', { name: 'Scopes asked for' });
    expect(
      within(scopes)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'See and download documentsdocuments:read',
      'Delete documents in the trash for goodtrash:deleteStrong',
    ]);
    const events = within(details).getByRole('region', { name: 'Events it hears' });
    expect(
      within(events)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['document.created', 'version.created']);
    expect(rowOf('Too New').className).toContain('bg-selected');
  });

  it('switch to another plugin, say when it hears no events, and close', async () => {
    const user = userEvent.setup();
    render(<PluginTable mayRunCommands plugins={[hello, tooNew]} onStep={vi.fn()} />);

    await user.click(rowOf('Too New'));
    await user.click(rowOf('Hello'));

    expect(panel().getAttribute('aria-label')).toBe('Details for Hello');
    const events = within(panel()).getByRole('region', { name: 'Events it hears' });
    expect(events.textContent).toBe('Events it hearsNone');
    expect(within(panel()).queryByRole('region', { name: 'Problems' })).toBeNull();

    await user.click(within(panel()).getByRole('button', { name: 'Close details' }));

    expect(screen.queryByRole('dialog', { name: /^Details for/ })).toBeNull();
  });

  it('open from Details in the ⋯ menu, which alone does not open them', async () => {
    const user = userEvent.setup();
    render(<PluginTable mayRunCommands plugins={[hello]} onStep={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'More for Hello' }));
    const menu = await screen.findByRole('menu');

    expect(screen.queryByRole('dialog', { name: /^Details for/ })).toBeNull();

    await user.click(within(menu).getByRole('menuitem', { name: 'Details' }));

    expect(panel().getAttribute('aria-label')).toBe('Details for Hello');
  });
});

describe('plugins that need other plugins on Settings → Plugins', () => {
  const ann = { id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c90', name: 'Ann Lee', deactivated: false };
  const at = '2026-10-21T09:05:00.000Z';
  const on: NonNullable<Plugin['installed']> = {
    version: '1.0.0',
    enabled: true,
    installedAt: at,
    installedBy: ann,
    switchedAt: at,
    switchedBy: ann,
    approvedScopes: ['documents:read'],
    approvedAt: at,
    approvedBy: ann,
    missingSettings: [],
  };
  const ocr: Plugin = {
    ...hello,
    name: 'ocr',
    displayName: 'OCR',
    state: 'enabled',
    installed: on,
    neededBy: [{ name: 'ai', displayName: 'AI', enabled: true }],
  };
  const ai: Plugin = {
    ...hello,
    name: 'ai',
    displayName: 'AI',
    state: 'enabled',
    installed: on,
    requires: [
      { name: 'ocr', displayName: 'OCR', range: '>=1.2.0' },
      { name: 'auto-tag', displayName: 'Auto-tag', range: '>=1.0.0' },
    ],
  };
  const ocrOff = {
    name: 'ocr',
    displayName: 'OCR',
    range: '>=1.2.0',
    problem: 'off',
    version: '1.3.0',
    why: 'it is off',
  } as const;
  const autoTagMissing = {
    name: 'auto-tag',
    displayName: 'Auto-tag',
    range: '>=1.0.0',
    problem: 'missing',
    version: '',
    why: 'it isn’t in the plugins folder',
  } as const;
  const aiOff: Plugin = {
    ...ai,
    state: 'installed',
    installed: { ...on, enabled: false },
    unmetNeeds: [ocrOff],
  };
  // By its fixed name: another row's hints name it too.
  const rowNamed = (name: string) =>
    screen.getAllByRole('row').find((row) => row.dataset.plugin === name) ?? document.body;
  const hintOf = (name: string, label: string) =>
    within(rowNamed(name)).queryByRole('note', { name: label });
  const stateCell = (name: string) =>
    within(rowNamed(name)).getAllByRole('cell')[2] ?? document.body;

  it('show under each name what it needs and what needs it', () => {
    render(<PluginTable mayRunCommands plugins={[ocr, ai]} onStep={vi.fn()} />);

    expect(hintOf('ai', 'Needs')?.textContent).toBe('Needs OCR >=1.2.0, Auto-tag >=1.0.0');
    expect(hintOf('ocr', 'Needed by')?.textContent).toBe('Needed by AI');
    expect(hintOf('ocr', 'Needs')).toBeNull();
    expect(hintOf('ai', 'Needed by')).toBeNull();
  });

  it('mark in amber only the needs that are not met', () => {
    const waiting: Plugin = { ...ai, unmetNeeds: [ocrOff] };
    render(<PluginTable mayRunCommands plugins={[waiting]} onStep={vi.fn()} />);

    const needs = within(hintOf('ai', 'Needs') ?? document.body);
    expect(needs.getByText(/^OCR >=1\.2\.0/).className).toContain('text-warning');
    expect(needs.getByText(/^Auto-tag >=1\.0\.0/).className).not.toContain('text-warning');
  });

  it.each([
    ['Needs OCR >=1.2.0', [ocrOff]],
    ['Needs OCR >=1.2.0 and Auto-tag >=1.0.0', [ocrOff, autoTagMissing]],
  ] as const)('name the unmet needs in a held-off plugin’s pill: %s', (pill, unmetNeeds) => {
    const waiting: Plugin = { ...ai, unmetNeeds: [...unmetNeeds] };
    render(<PluginTable mayRunCommands plugins={[waiting]} onStep={vi.fn()} />);

    expect(within(stateCell('ai')).getByText(pill)).toBeDefined();
  });

  it('keep the state pill of a plugin that is off, though its needs are not met', () => {
    render(<PluginTable mayRunCommands plugins={[aiOff]} onStep={vi.fn()} />);

    expect(within(stateCell('ai')).getByText('Installed')).toBeDefined();
  });

  it('list a plugin held off for a need in the "Waiting on another plugin" strip', () => {
    const waiting: Plugin = { ...ai, unmetNeeds: [ocrOff, autoTagMissing] };
    render(<PluginTable mayRunCommands plugins={[waiting, ocr]} onStep={vi.fn()} />);

    expect(screen.getByRole('region', { name: 'Waiting on another plugin' }).textContent).toBe(
      'Waiting on another plugin' +
        'AI is held off: it needs OCR >=1.2.0 (it is off) and Auto-tag >=1.0.0 (it isn’t in the' +
        ' plugins folder). It comes back by itself once that is fixed.',
    );
  });

  it.each([
    ['no unmet needs', ai],
    ['unmet needs, but is off', aiOff],
  ])('show no "Waiting on another plugin" strip for a plugin with %s', (_, plugin) => {
    render(<PluginTable mayRunCommands plugins={[plugin, ocr]} onStep={vi.fn()} />);

    expect(screen.queryByRole('region', { name: 'Waiting on another plugin' })).toBeNull();
  });

  it('leave a plugin that needs nothing and is needed by nothing as before', () => {
    render(<PluginTable mayRunCommands plugins={[hello]} onStep={vi.fn()} />);

    const name = within(rowOf('Hello')).getAllByRole('cell')[0];
    expect(name?.textContent).toBe('HelloSays hello in the worker’s log.1.0.0 · 1 scope');
    expect(within(rowOf('Hello')).queryAllByRole('note')).toEqual([]);
  });
});
