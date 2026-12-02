// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import type { Plugin } from '@/plugin-list';
import type { PersonLooking } from '@/signed-in';
import { admin as omar, autoTag, fileAddress, savedOnInstall } from '@/testing/auto-tag-plugin';
import { PluginPageOn } from '@/testing/plugin-page-on';
import {
  answerInvoice,
  fakeScreenFetch,
  ReadingThroughApi,
  readThrough,
} from '@/testing/screen-fetch';
import { PluginFileLoading } from './plugin-sections';

// A plugin's settings section on its page under Settings → Plugins (ADR 0109): drawn natively
// for an official plugin from the admin-only plugin read, under its settings form, in its own box.

/** The calls the fake api got (with their bodies), and its answer to each address. */
const api = vi.hoisted(() => ({
  calls: [] as { call: string; body: unknown }[],
  answers: new Map<string, { status: number; body: unknown }>(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, refresh: () => undefined, replace: () => undefined }),
}));

vi.mock('@/lib/api/client', () => ({
  createApiClient: () =>
    createClient<paths>({
      baseUrl: 'http://web.test',
      fetch: async (request: Request) => {
        const call = `${request.method} ${new URL(request.url).pathname}`;
        const text = await request.text();
        api.calls.push({ call, body: text === '' ? undefined : JSON.parse(text) });
        const answer = api.answers.get(call) ?? { status: 500, body: {} };
        return Response.json(answer.body, {
          status: answer.status,
          headers: answer.status >= 400 ? { 'content-type': 'application/problem+json' } : {},
        });
      },
    }),
}));

const readSettings = 'GET /api/v1/plugins/auto-tag/settings';
const saveSettings = 'PATCH /api/v1/plugins/auto-tag/settings';
const rulesCall = 'POST /api/v1/plugin-calls/auto-tag/rules';
const clearCall = 'POST /api/v1/plugin-calls/auto-tag/clear-history';

/** Auto-tag's one plain setting, as the api reads it, holding `value`. */
const settingsAnswer = (value: string | null) => ({
  missingRequired: [],
  settings: [
    {
      key: 'pdfTag',
      type: 'text',
      label: 'PDF tag',
      help: null,
      required: false,
      default: 'PDF',
      minLength: null,
      maxLength: null,
      pattern: null,
      patternMessage: null,
      multiline: false,
      value,
    },
  ],
});

/** The settings section props as a fake section reads them. */
interface Props {
  person: { name: string; role: string };
  can: (action: string) => boolean;
  call: (
    name: string,
    input?: unknown,
  ) => Promise<{ ok: boolean; answer?: unknown; code?: string }>;
  refresh: () => void;
  plugin: { name: string; version: string };
}

/** Each props object a fake section was drawn with, newest last. */
let drawnWith: Props[];

/** A section that says what it was given, and has a "Clear history" button. */
function Rules(props: Props) {
  drawnWith.push(props);
  const [said, setSaid] = useState('');
  const { person, can, call, plugin } = props;
  return (
    <div>
      <p>
        Rules for {person.name}, a {person.role}
        {can('plugins.manage') ? ', who may manage plugins' : ''} · {plugin.name} {plugin.version}
      </p>
      <button
        type="button"
        onClick={() => {
          void call('clear-history', {}).then((outcome) => {
            setSaid(outcome.ok ? 'Cleared' : `Refused: ${outcome.code ?? ''}`);
          });
        }}
      >
        Clear history
      </button>
      <button
        type="button"
        onClick={() => {
          void call('reason', {}).then((outcome) => {
            setSaid(outcome.ok ? 'Answered' : `Refused: ${outcome.code ?? ''}`);
          });
        }}
      >
        Ask a document call
      </button>
      <p>{said}</p>
    </div>
  );
}

let load: ReturnType<typeof vi.fn<(address: string) => Promise<unknown>>>;

beforeEach(() => {
  api.calls = [];
  api.answers.clear();
  api.answers.set(readSettings, { status: 200, body: settingsAnswer(null) });
  api.answers.set(rulesCall, { status: 200, body: { answer: { rules: [] } } });
  api.answers.set(clearCall, { status: 200, body: { answer: { message: 'Cleared' } } });
  drawnWith = [];
  load = vi.fn(() => Promise.resolve({ default: { settingsSections: { rules: Rules } } }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Auto-tag's page on its Settings tab as `plugin`, for `person`. */
function show(plugin: Plugin = autoTag(), person: PersonLooking = omar) {
  const user = userEvent.setup();
  render(
    <PluginFileLoading value={load}>
      <PluginPageOn tab="settings" mayRunCommands plugin={plugin} person={person} />
    </PluginFileLoading>,
  );
  return user;
}

const section = () => screen.findByRole('region', { name: 'Auto-tag rules' });
const form = () => screen.findByRole('form', { name: 'Auto-tag settings' });
const saveButton = () => screen.getByRole('button', { name: 'Save changes' });
const greyLine = 'Auto-tag’s own settings show here once it’s on and running';

describe('an official plugin’s settings section', () => {
  it('shows under its settings form in the “Official plugin” card, given no document', async () => {
    show();

    const shown = await section();
    expect(
      await within(shown).findByText(
        'Rules for Omar Ali, a admin, who may manage plugins · auto-tag 1.2.0',
      ),
    ).toBeDefined();
    expect(within(shown).getByText('Official plugin')).toBeDefined();
    expect(load).toHaveBeenCalledWith(fileAddress);
    expect((await form()).compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(Object.keys(drawnWith.at(-1) ?? {}).sort()).toEqual([
      'api',
      'call',
      'can',
      'person',
      'plugin',
      'refresh',
    ]);
    // What the plugin draws itself is marked as the plugin's.
    expect(shown.querySelector('[data-plugin="auto-tag"]')?.textContent).toContain('Omar Ali');
  });

  it('runs a settings call with no document, and its buttons never touch the Save bar', async () => {
    const user = show();
    const shown = await section();
    await within(shown).findByText(/Rules for Omar Ali/u);
    await user.type(within(await form()).getByLabelText(/PDF tag/u), 'Papers');
    expect(screen.getByText('1 unsaved change')).toBeDefined();

    await user.click(within(shown).getByRole('button', { name: 'Clear history' }));

    expect(await within(shown).findByText('Cleared')).toBeDefined();
    expect(api.calls.find(({ call }) => call === clearCall)?.body).toEqual({ input: {} });
    expect(api.calls.some(({ call }) => call === saveSettings)).toBe(false);
    // The form's unsaved value stays, unsaved, and never reaches the section.
    expect(screen.getByText('1 unsaved change')).toBeDefined();
    expect(within(await form()).getByLabelText<HTMLInputElement>(/PDF tag/u).value).toBe(
      'PDFPapers',
    );
    expect(JSON.stringify(drawnWith.map(({ person, plugin }) => [person, plugin]))).not.toContain(
      'Papers',
    );
  });

  it('reads the api through api as a document section does: as the person looking, naming its plugin', async () => {
    const browser = fakeScreenFetch();
    answerInvoice(browser);
    load.mockResolvedValue({ default: { settingsSections: { rules: ReadingThroughApi } } });
    show();

    expect(await within(await section()).findByText('Read Invoice')).toBeDefined();
    expect(browser.sent).toEqual(readThrough('auto-tag'));
  });

  it('refuses a document call from the section without asking the api', async () => {
    const user = show();
    const shown = await section();

    await user.click(await within(shown).findByRole('button', { name: 'Ask a document call' }));

    expect(await within(shown).findByText('Refused: not_allowed')).toBeDefined();
    expect(api.calls.some(({ call }) => call.includes('/plugin-calls/auto-tag/reason'))).toBe(
      false,
    );
  });

  it('is drawn again after each save of the form', async () => {
    api.answers.set(saveSettings, { status: 200, body: settingsAnswer('Papers') });
    const user = show();
    const shown = await section();
    await within(shown).findByText(/Rules for Omar Ali/u);
    const drawsBefore = api.calls.filter(({ call }) => call === rulesCall).length;
    await user.type(within(await form()).getByLabelText(/PDF tag/u), 'Papers');

    await user.click(saveButton());

    expect(await screen.findByText('Auto-tag settings saved')).toBeDefined();
    await within(await section()).findByText(/Rules for Omar Ali/u);
    expect(api.calls.filter(({ call }) => call === rulesCall).length).toBe(drawsBefore + 1);
  });

  it.each<[string, Partial<Plugin>]>([
    [
      'is off',
      { state: 'installed', runs: false, installed: { ...savedOnInstall(), enabled: false } },
    ],
    [
      'needs settings',
      { runs: false, installed: { ...savedOnInstall(), missingSettings: [pdfTag] } },
    ],
    [
      'waits on a plugin it needs',
      {
        runs: false,
        unmetNeeds: [
          {
            name: 'ocr',
            displayName: 'OCR',
            range: '>=1.0.0',
            problem: 'off',
            version: '1.0.0',
            why: 'it is off',
          },
        ],
      },
    ],
    ['can’t be read', { state: 'cant_be_read', runs: false, settingsSection: null }],
    ['has its folder missing', { state: 'missing', runs: false, settingsSection: null }],
  ])(
    'shows the grey line in its place while the plugin %s, the form still usable',
    async (_, fields) => {
      const user = show(autoTag(fields));

      expect(await screen.findByText(greyLine)).toBeDefined();
      expect(screen.queryByRole('region', { name: 'Auto-tag rules' })).toBeNull();
      expect(load).not.toHaveBeenCalled();
      await user.type(within(await form()).getByLabelText(/PDF tag/u), 'Papers');
      expect(saveButton().getAttribute('aria-disabled') ?? 'false').not.toBe('true');
    },
  );

  it('says “Couldn’t load” in its box only when its UI file fails', async () => {
    load = vi.fn(() => Promise.reject(new Error('offline')));
    show();

    expect(await within(await section()).findByText('Couldn’t load')).toBeDefined();
    expect(await form()).toBeDefined();
  });

  it('says “Couldn’t load” in its box only when its read call fails', async () => {
    api.answers.set(rulesCall, {
      status: 502,
      body: { code: 'plugin_call_failed', detail: 'Auto-tag couldn’t answer.' },
    });
    show();

    expect(await within(await section()).findByText('Couldn’t load')).toBeDefined();
    expect(drawnWith).toHaveLength(0);
    expect(await form()).toBeDefined();
  });

  it('says “Couldn’t show this part” when it throws, and Try again draws it afresh', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let broken = true;
    load = vi.fn(() =>
      Promise.resolve({
        default: {
          settingsSections: {
            rules: () => {
              if (broken) throw new Error('No rules');
              return <p>Rules back</p>;
            },
          },
        },
      }),
    );
    const user = show();
    const shown = await section();

    expect(await within(shown).findByText('Couldn’t show this part')).toBeDefined();
    broken = false;
    await user.click(within(shown).getByRole('button', { name: 'Try again' }));
    expect(await within(shown).findByText('Rules back')).toBeDefined();
  });

  it('is never shown to a Member', async () => {
    show(autoTag(), { id: 'u8', name: 'Ali Khan', role: 'member', can: ['documents.view'] });

    await form();
    expect(screen.queryByRole('region', { name: 'Auto-tag rules' })).toBeNull();
    expect(screen.queryByText(greyLine)).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it.each(['light', 'dark'])('draws its card in %s mode with theme colours only', async (theme) => {
    document.documentElement.dataset.theme = theme;
    show();

    const shown = await section();
    await within(shown).findByText(/Rules for Omar Ali/u);
    const classes = [...shown.querySelectorAll('[class]')].map((element) =>
      element.getAttribute('class'),
    );
    expect(classes.join(' ')).not.toMatch(/\b(?:bg|text|border)-(?:white|black|gray|slate)\b/u);
  });
});

const pdfTag = { key: 'pdfTag', label: 'PDF tag' };
