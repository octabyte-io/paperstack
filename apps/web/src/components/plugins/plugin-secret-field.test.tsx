// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { components, paths } from '@/lib/api/schema.gen';
import { secretLine } from '@/plugin-settings';
import { PluginSettingsForm } from './plugin-settings-form';

type PluginSettings = components['schemas']['PluginSettings'];
type Secret = Extract<PluginSettings['settings'][number], { type: 'secret' }>;

/** The calls the fake api got (with their bodies), and its answer to each address. */
const api = vi.hoisted(() => ({
  calls: [] as { call: string; body: unknown }[],
  answers: new Map<string, { status: number; body: unknown }>(),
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
        return Response.json(answer.body, { status: answer.status });
      },
    }),
}));

const read = 'GET /api/v1/plugins/settings-check/settings';
const save = 'PATCH /api/v1/plugins/settings-check/settings';

const sara = {
  id: '0193a6f2-9f41-7a7e-8d42-6f8b1e5a7c91',
  name: 'Sara Lind',
  email: 'sara@example.com',
  deactivated: false,
};

/** A secret as the api answers it: set on 12 Oct by Sara Lind unless told otherwise. */
const secret = (key: string, label: string, fields: Partial<Secret> = {}): Secret => ({
  key,
  type: 'secret',
  label,
  help: null,
  required: false,
  state: 'set',
  setAt: '2026-10-12T12:00:00.000Z',
  setBy: sara,
  ...fields,
});

/** The settings check plugin: one plain setting, then its secrets (the api keeps manifest order). */
function settingsCheck(secrets: Secret[]): PluginSettings {
  return {
    missingRequired: [],
    settings: [
      secrets[0] ?? secret('apiKey', 'API key', { required: true }),
      {
        key: 'greeting',
        type: 'text',
        label: 'Greeting',
        help: null,
        required: false,
        default: 'Hello',
        minLength: null,
        maxLength: null,
        pattern: null,
        patternMessage: null,
        multiline: false,
        value: null,
      },
      ...secrets.slice(1),
    ],
  };
}

const apiKey = secret('apiKey', 'API key', { required: true });
const webhookToken = secret('webhookToken', 'Webhook token');

beforeEach(() => {
  api.calls = [];
  api.answers = new Map([[read, { status: 200, body: settingsCheck([apiKey, webhookToken]) }]]);
});

afterEach(() => {
  cleanup();
});

/** Shows the settings check plugin's form, once its settings are read. */
async function shown() {
  render(<PluginSettingsForm name="settings-check" displayName="Settings check" />);
  await screen.findByRole('textbox', { name: 'Greeting' });
}

const fieldOf = (key: string) => screen.getByTestId(`secret-field-${key}`);

describe('the secrets on a plugin’s settings form', () => {
  it('come after the plain settings, in a Secrets group of their own', async () => {
    await shown();

    const group = screen.getByRole('group', { name: 'Secrets' });
    expect(
      within(group)
        .getAllByTestId(/^secret-field-/)
        .map((field) => field.dataset.testid),
    ).toEqual(['secret-field-apiKey', 'secret-field-webhookToken']);
    const greeting = screen.getByTestId('setting-field-greeting');
    expect(greeting.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('show a set secret as “Set 12 Oct by Sara Lind” with Replace, and Clear only when optional', async () => {
    await shown();

    const required = within(fieldOf('apiKey'));
    expect(required.getByText('Set 12 Oct by Sara Lind')).toBeTruthy();
    expect(required.getByRole('button', { name: 'Replace' })).toBeTruthy();
    expect(required.queryByRole('button', { name: 'Clear' })).toBeNull();
    const optional = within(fieldOf('webhookToken'));
    expect(optional.getByRole('button', { name: 'Replace' })).toBeTruthy();
    expect(optional.getByRole('button', { name: 'Clear' })).toBeTruthy();
    // Nothing of a set secret is on the page, not even an empty box for it.
    expect(document.querySelectorAll('input[type="password"]')).toHaveLength(0);
  });

  it('show a secret not set as “Not set”, with a box to enter it', async () => {
    api.answers.set(read, {
      status: 200,
      body: settingsCheck([
        secret('apiKey', 'API key', { required: true, state: 'notSet', setAt: null, setBy: null }),
      ]),
    });
    await shown();

    const field = within(fieldOf('apiKey'));
    expect(field.getByText('Not set')).toBeTruthy();
    expect(field.getByLabelText('API key').getAttribute('type')).toBe('password');
    expect(field.queryByRole('button', { name: 'Replace' })).toBeNull();
  });

  it('show an unreadable secret in red: “Can’t be read, enter it again”', async () => {
    api.answers.set(read, {
      status: 200,
      body: settingsCheck([secret('apiKey', 'API key', { required: true, state: 'unreadable' })]),
    });
    await shown();

    const line = within(fieldOf('apiKey')).getByText('Can’t be read, enter it again');
    expect(line.className).toContain('text-danger');
    expect(within(fieldOf('apiKey')).getByLabelText('API key')).toBeTruthy();
  });

  it('send a replaced secret and a cleared one, and only those', async () => {
    await shown();
    const user = userEvent.setup();

    await user.click(within(fieldOf('apiKey')).getByRole('button', { name: 'Replace' }));
    const box = within(fieldOf('apiKey')).getByLabelText('API key');
    expect((box as HTMLInputElement).value).toBe('');
    await user.type(box, 'sk-new');
    await user.click(within(fieldOf('webhookToken')).getByRole('button', { name: 'Clear' }));
    expect(within(fieldOf('webhookToken')).getByText('Will be cleared when you save')).toBeTruthy();
    expect(screen.getByText('2 unsaved changes')).toBeTruthy();
    api.answers.set(save, { status: 200, body: settingsCheck([apiKey]) });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Settings check settings saved')).toBeTruthy();
    expect(api.calls.at(-1)).toEqual({
      call: save,
      body: { settings: { apiKey: 'sk-new', webhookToken: null } },
    });
    expect(document.querySelectorAll('input[type="password"]')).toHaveLength(0);
  });

  it('send nothing for a secret whose Replace is cancelled or left empty', async () => {
    await shown();
    const user = userEvent.setup();

    await user.click(within(fieldOf('apiKey')).getByRole('button', { name: 'Replace' }));
    expect(screen.queryByText(/unsaved/)).toBeNull();
    await user.click(within(fieldOf('apiKey')).getByRole('button', { name: 'Cancel' }));
    await user.click(within(fieldOf('webhookToken')).getByRole('button', { name: 'Clear' }));
    await user.click(within(fieldOf('webhookToken')).getByRole('button', { name: 'Undo' }));

    expect(screen.queryByText(/unsaved/)).toBeNull();
    expect(within(fieldOf('apiKey')).getByText('Set 12 Oct by Sara Lind')).toBeTruthy();
  });
});

describe('a secret’s line', () => {
  it('names the year when it was set in another one', () => {
    expect(
      secretLine(secret('apiKey', 'API key', { setAt: '2025-03-04T12:00:00.000Z' }), {
        now: new Date('2026-10-22T12:00:00.000Z'),
        timeZone: 'UTC',
      }),
    ).toBe('Set 4 Mar 2025 by Sara Lind');
  });
});
