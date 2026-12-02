// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components, paths } from '@/lib/api/schema.gen';
import type { Plugin } from '@/plugin-list';
import { PluginPageOn } from '@/testing/plugin-page-on';
import { PluginSettingsForm } from './plugin-settings-form';

type PluginSettings = components['schemas']['PluginSettings'];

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

const read = 'GET /api/v1/plugins/settings-check/settings';
const save = 'PATCH /api/v1/plugins/settings-check/settings';

/** The settings check plugin's plain settings: one of each kind, as the api answers them. */
function settingsCheck(values: Record<string, unknown> = {}): PluginSettings {
  const value = <T,>(key: string, fallback: T | null = null) =>
    (key in values ? values[key] : fallback) as T | null;
  return {
    missingRequired: [],
    settings: [
      {
        key: 'greeting',
        type: 'text',
        label: 'Greeting',
        help: 'Said at the top of every note.',
        required: false,
        default: 'Hello',
        minLength: 2,
        maxLength: 20,
        pattern: null,
        patternMessage: null,
        multiline: false,
        value: value<string>('greeting'),
      },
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
        multiline: true,
        value: value<string>('signature', 'Sara'),
      },
      {
        key: 'pages',
        type: 'number',
        label: 'Pages',
        help: 'How many pages to read.',
        required: true,
        default: 20,
        min: 10,
        max: 100,
        integer: true,
        value: value<number>('pages'),
      },
      {
        key: 'loud',
        type: 'toggle',
        label: 'Loud',
        help: null,
        required: false,
        default: false,
        value: value<boolean>('loud'),
      },
      {
        key: 'language',
        type: 'select',
        label: 'Language',
        help: null,
        required: false,
        default: 'en',
        options: [
          { value: 'en', label: 'English' },
          { value: 'de', label: 'German' },
        ],
        value: value<string>('language'),
      },
    ],
  };
}

beforeEach(() => {
  api.calls = [];
  api.answers = new Map([[read, { status: 200, body: settingsCheck() }]]);
});

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
});

/** Shows the settings check plugin's form, once its settings are read. */
async function shown() {
  render(<PluginSettingsForm name="settings-check" displayName="Settings check" />);
  await screen.findByRole('textbox', { name: 'Greeting' });
}

/** The tag ("Default", "Changed" or "Not set") on setting `label`'s line. */
const tagOf = (label: string) => screen.getByTestId(`setting-tag-${label}`).textContent;

describe('a plugin’s settings form', () => {
  it('draws one control per kind, in the manifest’s order, each with its help and required mark', async () => {
    await shown();

    const greeting = screen.getByRole('textbox', { name: 'Greeting' });
    expect(greeting.tagName).toBe('INPUT');
    expect((greeting as HTMLInputElement).value).toBe('Hello');
    expect(screen.getByText('Said at the top of every note.')).toBeTruthy();
    const signature = screen.getByRole('textbox', { name: /Signature/ });
    expect(signature.tagName).toBe('TEXTAREA');
    expect((signature as HTMLTextAreaElement).value).toBe('Sara');
    const pages = screen.getByRole('textbox', { name: /Pages/ });
    expect(pages.getAttribute('inputmode')).toBe('numeric');
    expect((pages as HTMLInputElement).value).toBe('20');
    expect(screen.getByText('10 to 100, whole numbers')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Loud' }).getAttribute('aria-checked')).toBe('false');
    const language = screen.getByRole('combobox', { name: 'Language' });
    expect((language as HTMLSelectElement).value).toBe('en');
    expect(
      within(language)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['English', 'German']);
    expect(
      screen
        .getAllByTestId(/^setting-/)
        .filter((element) => element.dataset.testid?.startsWith('setting-field-'))
        .map((element) => element.dataset.testid),
    ).toEqual([
      'setting-field-greeting',
      'setting-field-signature',
      'setting-field-pages',
      'setting-field-loud',
      'setting-field-language',
    ]);
    expect(screen.getAllByText('Required')).toHaveLength(2);
    expect(api.calls.map(({ call }) => call)).toEqual([read]);
  });

  it('tags each setting “Default” or “Changed”, and “Use default” clears a value of one’s own', async () => {
    api.answers.set(read, { status: 200, body: settingsCheck({ pages: 40 }) });
    await shown();
    const user = userEvent.setup();

    expect(tagOf('Greeting')).toBe('Default');
    expect(tagOf('Pages')).toBe('Changed');
    expect(tagOf('Signature')).toBe('Changed');
    expect(tagOf('Loud')).toBe('Default');

    await user.type(screen.getByRole('textbox', { name: 'Greeting' }), ' there');
    expect(tagOf('Greeting')).toBe('Changed');

    const pages = screen.getByTestId('setting-field-pages');
    await user.click(within(pages).getByRole('button', { name: 'Use default' }));
    expect(tagOf('Pages')).toBe('Default');
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: /Pages/ }).value).toBe('20');
    // A required setting with no default has nothing to go back to.
    expect(
      within(screen.getByTestId('setting-field-signature')).queryByRole('button', {
        name: 'Use default',
      }),
    ).toBeNull();
  });

  it('saves only the changed settings from the sticky bar, then shows them as saved', async () => {
    api.answers.set(read, { status: 200, body: settingsCheck({ pages: 40 }) });
    await shown();
    const user = userEvent.setup();
    const saveButton = screen.getByRole('button', { name: 'Save changes' });
    expect(saveButton.getAttribute('aria-disabled')).toBe('true');
    expect(saveButton.closest('div')?.className).toContain('sticky');

    const pages = screen.getByRole('textbox', { name: /Pages/ });
    await user.clear(pages);
    await user.type(pages, '50');
    await user.click(screen.getByRole('switch', { name: 'Loud' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'de');
    await user.click(
      within(screen.getByTestId('setting-field-language')).getByRole('button', {
        name: 'Use default',
      }),
    );
    expect(screen.getByText('2 unsaved changes')).toBeTruthy();
    api.answers.set(save, {
      status: 200,
      body: settingsCheck({ pages: 50, loud: true }),
    });
    await user.click(saveButton);

    expect(await screen.findByText('Settings check settings saved')).toBeTruthy();
    expect(api.calls.at(-1)).toEqual({ call: save, body: { settings: { pages: 50, loud: true } } });
    expect(tagOf('Loud')).toBe('Changed');
    expect(screen.queryByText(/unsaved/)).toBeNull();
  });

  it('sends null to clear a value back to its default, and a typed non-number as typed', async () => {
    api.answers.set(read, { status: 200, body: settingsCheck({ greeting: 'Hi', pages: 40 }) });
    await shown();
    const user = userEvent.setup();

    await user.clear(screen.getByRole('textbox', { name: 'Greeting' }));
    const pages = screen.getByRole('textbox', { name: /Pages/ });
    await user.clear(pages);
    await user.type(pages, 'lots');
    api.answers.set(save, { status: 200, body: settingsCheck() });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await screen.findByText('Settings check settings saved');
    expect(api.calls.at(-1)?.body).toEqual({ settings: { greeting: null, pages: 'lots' } });
  });

  it('after a refused save, lists every problem at the top with links, and each under its setting', async () => {
    await shown();
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: 'Greeting' }), ' and welcome to everyone');
    await user.clear(screen.getByRole('textbox', { name: /Signature/ }));
    api.answers.set(save, {
      status: 400,
      body: {
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        code: 'validation_failed',
        detail: '2 fields need fixing.',
        errors: [
          { field: 'settings.greeting', message: 'Greeting must be at most 20 characters' },
          { field: 'settings.signature', message: 'Signature can’t be left empty' },
        ],
      },
    });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText('Not saved: 2 fields need fixing')).toBeTruthy();
    const link = within(summary).getByRole('link', { name: 'Signature' });
    const signature = screen.getByRole('textbox', { name: /Signature/ });
    expect(link.getAttribute('href')).toBe(`#${signature.id}`);
    await user.click(link);
    expect(document.activeElement).toBe(signature);
    expect(signature.getAttribute('aria-invalid')).toBe('true');
    expect(
      within(screen.getByTestId('setting-field-greeting')).getByText(
        'Greeting must be at most 20 characters',
      ),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('setting-field-signature')).getByText(
        'Signature can’t be left empty',
      ),
    ).toBeTruthy();
    // Nothing was saved: the typed values stay to be fixed.
    expect(tagOf('Greeting')).toBe('Changed');
  });

  it('says why when the api refuses the save for another reason', async () => {
    await shown();
    const user = userEvent.setup();
    await user.click(screen.getByRole('switch', { name: 'Loud' }));
    api.answers.set(save, {
      status: 409,
      body: {
        code: 'plugin_held_off',
        detail: 'Settings check can’t be changed while its folder is missing.',
      },
    });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(
      await screen.findByText('Settings check can’t be changed while its folder is missing.'),
    ).toBeTruthy();
  });

  it.each(['light', 'dark'])('renders in %s mode with theme colours only', async (theme) => {
    document.documentElement.dataset.theme = theme;
    await shown();

    const form = screen.getByRole('form', { name: 'Settings check settings' });
    expect(within(form).getAllByTestId(/^setting-field-/)).toHaveLength(5);
    const classes = [...form.querySelectorAll('[class]')].map((element) =>
      element.getAttribute('class'),
    );
    expect(classes.join(' ')).not.toMatch(/\b(?:bg|text|border)-(?:white|black|gray|slate)\b/u);
  });
});

/** Language options as a manifest lists them: not A to Z, so the order sent is the manifest's. */
const languages = [
  { value: 'eng', label: 'English' },
  { value: 'deu', label: 'German' },
  { value: 'fra', label: 'French' },
  { value: 'spa', label: 'Spanish' },
  { value: 'ita', label: 'Italian' },
  { value: 'deu_frak', label: 'German (Fraktur)' },
  { value: 'pol', label: 'Polish' },
  { value: 'nld', label: 'Dutch' },
  { value: 'swe', label: 'Swedish' },
];

/** A plugin with one pick-several setting, Languages, over the first `count` language options. */
function choicesCheck({
  count = languages.length,
  value = null,
}: { count?: number; value?: string[] | null } = {}): PluginSettings {
  return {
    missingRequired: [],
    settings: [
      {
        key: 'languages',
        type: 'multi_select',
        label: 'Languages',
        help: 'The languages your documents are written in.',
        required: true,
        default: ['eng'],
        max: 3,
        options: languages.slice(0, count),
        value,
      },
    ],
  };
}

/** Shows the form with the Languages setting `answer` holds; the setting's line, once read. */
async function shownChoices(answer: PluginSettings) {
  api.answers.set(read, { status: 200, body: answer });
  render(<PluginSettingsForm name="settings-check" displayName="Settings check" />);
  return within(await screen.findByTestId('setting-field-languages'));
}

/** The labels of the Languages boxes, or only the ticked ones. */
const boxes = ({ onlyTicked = false } = {}) =>
  within(screen.getByTestId('setting-field-languages'))
    .queryAllByRole<HTMLInputElement>('checkbox')
    .filter((box) => !onlyTicked || box.checked)
    .map((box) => box.closest('label')?.textContent);

describe('a pick-several setting on the form', () => {
  it('draws plain checkboxes for up to 8 options, the default ticked and tagged “Default”', async () => {
    const field = await shownChoices(choicesCheck({ count: 8 }));

    expect(boxes()).toEqual(languages.slice(0, 8).map(({ label }) => label));
    expect(boxes({ onlyTicked: true })).toEqual(['English']);
    expect(field.queryByRole('searchbox')).toBeNull();
    expect(field.getByText('The languages your documents are written in.')).toBeTruthy();
    expect(field.getByText('Up to 3')).toBeTruthy();
    expect(tagOf('Languages')).toBe('Default');
  });

  it('draws a search box and removable chips for more than 8 options; searching narrows the list', async () => {
    const field = await shownChoices(choicesCheck({ value: ['eng', 'pol'] }));
    const user = userEvent.setup();

    expect(boxes()).toEqual(languages.map(({ label }) => label));
    const chips = within(field.getByRole('list', { name: 'Languages ticked' }));
    expect(chips.getAllByRole('listitem').map((chip) => chip.textContent)).toEqual([
      'English',
      'Polish',
    ]);

    await user.type(field.getByRole('searchbox', { name: 'Languages' }), 'GERMAN');
    expect(boxes()).toEqual(['German', 'German (Fraktur)']);
    await user.clear(field.getByRole('searchbox', { name: 'Languages' }));
    await user.type(field.getByRole('searchbox', { name: 'Languages' }), 'Klingon');
    expect(boxes()).toEqual([]);
    expect(field.getByText('No matches')).toBeTruthy();

    await user.click(chips.getByRole('button', { name: 'Remove Polish' }));
    expect(chips.getAllByRole('listitem').map((chip) => chip.textContent)).toEqual(['English']);
    expect(tagOf('Languages')).toBe('Changed');
  });

  it('sends the ticks in the manifest’s option order, whatever order they were ticked in', async () => {
    const field = await shownChoices(choicesCheck({ value: [] }));
    const user = userEvent.setup();

    await user.click(field.getByRole('checkbox', { name: 'Dutch' }));
    await user.click(field.getByRole('checkbox', { name: 'German' }));
    await user.click(field.getByRole('checkbox', { name: 'English' }));
    api.answers.set(save, { status: 200, body: choicesCheck({ value: ['eng', 'deu', 'nld'] }) });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await screen.findByText('Settings check settings saved');
    expect(api.calls.at(-1)?.body).toEqual({ settings: { languages: ['eng', 'deu', 'nld'] } });
  });

  it('refuses a tick past the most allowed', async () => {
    const field = await shownChoices(choicesCheck({ count: 5, value: ['eng', 'deu'] }));
    const user = userEvent.setup();

    await user.click(field.getByRole('checkbox', { name: 'Spanish' }));
    const italian = field.getByRole<HTMLInputElement>('checkbox', { name: 'Italian' });
    expect(italian.disabled).toBe(true);
    await user.click(italian);
    expect(boxes({ onlyTicked: true })).toEqual(['English', 'German', 'Spanish']);

    await user.click(field.getByRole('checkbox', { name: 'German' }));
    expect(italian.disabled).toBe(false);
  });

  it('shows the api’s refusal of an empty list under it, and “Use default” brings the default back', async () => {
    const field = await shownChoices(choicesCheck({ count: 5 }));
    const user = userEvent.setup();

    await user.click(field.getByRole('checkbox', { name: 'English' }));
    expect(tagOf('Languages')).toBe('Changed');
    api.answers.set(save, {
      status: 400,
      body: {
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        code: 'validation_failed',
        detail: '1 field needs fixing.',
        errors: [{ field: 'settings.languages', message: 'Tick at least one of Languages' }],
      },
    });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await field.findByText('Tick at least one of Languages')).toBeTruthy();
    expect(api.calls.at(-1)?.body).toEqual({ settings: { languages: [] } });
    const link = within(screen.getByRole('alert')).getByRole('link', { name: 'Languages' });
    await user.click(link);
    expect(document.activeElement).toBe(field.getByRole('group', { name: 'Languages' }));

    await user.click(field.getByRole('button', { name: 'Use default' }));
    expect(boxes({ onlyTicked: true })).toEqual(['English']);
    expect(tagOf('Languages')).toBe('Default');
    expect(screen.queryByText(/unsaved/)).toBeNull();
  });

  it.each(['light', 'dark'])(
    'draws its picker in %s mode with theme colours only',
    async (theme) => {
      document.documentElement.dataset.theme = theme;
      const field = await shownChoices(choicesCheck({ value: ['eng', 'deu'] }));

      expect(field.getByRole('searchbox', { name: 'Languages' })).toBeTruthy();
      const classes = [...screen.getByTestId('setting-field-languages').querySelectorAll('[class]')]
        .map((element) => element.getAttribute('class'))
        .join(' ');
      expect(classes).not.toMatch(/\b(?:bg|text|border)-(?:white|black|gray|slate)\b/u);
      expect(classes).toContain('overflow-y-auto');
    },
  );
});

describe('a plugin’s page', () => {
  const plugin: Plugin = {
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
    state: 'available',
    runs: false,
    installed: null,
    problems: [],
  };

  it('hold the settings form once the plugin is installed', async () => {
    render(
      <PluginPageOn
        tab="settings"
        mayRunCommands
        plugin={{
          ...plugin,
          state: 'installed',
          installed: {
            version: '1.0.0',
            enabled: false,
            installedAt: '2026-10-12T09:00:00.000Z',
            installedBy: {
              id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91',
              name: 'Sara Lind',
              deactivated: false,
            },
            switchedAt: null,
            switchedBy: null,
            approvedScopes: [],
            approvedAt: null,
            approvedBy: null,
            missingSettings: [],
          },
        }}
      />,
    );

    const part = screen.getByRole('region', { name: 'Settings' });
    expect(await within(part).findByRole('textbox', { name: 'Greeting' })).toBeTruthy();
  });

  it('have no settings part before it is installed', () => {
    render(<PluginPageOn tab="settings" mayRunCommands plugin={plugin} />);

    expect(screen.queryByRole('region', { name: 'Settings' })).toBeNull();
    expect(api.calls).toEqual([]);
  });
});
