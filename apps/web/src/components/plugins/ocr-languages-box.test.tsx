// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import createClient from 'openapi-fetch';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { paths } from '@/lib/api/schema.gen';
import { admin as omar, autoTag } from '@/testing/auto-tag-plugin';
import { PluginPageOn } from '@/testing/plugin-page-on';
import { PluginFileLoading } from './plugin-sections';

// OCR's "Languages on this server" box on its page under Settings → Plugins (ADR 0109), as the page
// treats it: it follows only saved settings, so it is drawn again after each Save of the form and
// never for an unsaved tick, and when its call fails it says "Couldn't load" while the form stays
// usable. The box here stands in for OCR's own: it draws what the `languages` call answers.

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

const readSettings = 'GET /api/v1/plugins/ocr/settings';
const saveSettings = 'PATCH /api/v1/plugins/ocr/settings';
const languagesCall = 'POST /api/v1/plugin-calls/ocr/languages';

/** OCR's Languages setting, as the api reads it, with `value` saved. */
const settingsAnswer = (value: string[] | null) => ({
  missingRequired: [],
  settings: [
    {
      key: 'languages',
      type: 'multi_select',
      label: 'Languages',
      help: null,
      required: true,
      default: ['eng'],
      max: 3,
      options: [
        { value: 'eng', label: 'English' },
        { value: 'deu', label: 'German' },
        { value: 'pol', label: 'Polish' },
      ],
      value,
    },
  ],
});

/** The `languages` call's answer with `missing` ticked but not installed. */
const languagesAnswer = (missing: { code: string; name: string }[]) => ({
  answer: {
    installed: [{ code: 'eng', name: 'English', kind: 'built_in' }],
    unknownFiles: [],
    missing,
  },
});

/** A stand-in for OCR's box: one line per ticked language that isn't installed, or "All fine". */
function LanguagesBox({
  call,
}: {
  call: (name: string, input: unknown) => Promise<{ ok: boolean; answer?: unknown }>;
}) {
  const [lines, setLines] = useState<string[] | undefined>();
  useEffect(() => {
    void call('languages', null).then((outcome) => {
      const missing = (outcome.answer as { missing: { name: string }[] } | undefined)?.missing;
      setLines((missing ?? []).map(({ name }) => `${name} is ticked but isn’t installed`));
    });
  }, [call]);
  if (lines === undefined) return <p>Checking…</p>;
  return <p>{lines.length === 0 ? 'All fine' : lines.join('; ')}</p>;
}

/** OCR, official, on and running, with its "Languages on this server" settings section. */
const ocr = autoTag({
  name: 'ocr',
  displayName: 'OCR',
  settingsSection: {
    key: 'languages',
    title: 'Languages on this server',
    call: 'languages',
    settingsCalls: ['languages'],
    file: '/api/v1/plugins/ocr/ui/5d1e2a.js',
    css: null,
    frame: null,
  },
});

beforeEach(() => {
  api.calls = [];
  api.answers.clear();
  api.answers.set(readSettings, { status: 200, body: settingsAnswer(['pol']) });
  api.answers.set(languagesCall, {
    status: 200,
    body: languagesAnswer([{ code: 'pol', name: 'Polish' }]),
  });
});

afterEach(cleanup);

/** OCR's page on its Settings tab, for Omar, an Admin. */
function show() {
  const user = userEvent.setup();
  const load = () =>
    Promise.resolve({ default: { settingsSections: { languages: LanguagesBox } } });
  render(
    <PluginFileLoading value={load}>
      <PluginPageOn tab="settings" mayRunCommands plugin={ocr} person={omar} />
    </PluginFileLoading>,
  );
  return user;
}

const box = () => screen.findByRole('region', { name: 'Languages on this server' });
const form = async () => within(await screen.findByRole('form', { name: 'OCR settings' }));
const asked = () => api.calls.filter(({ call }) => call === languagesCall).length;

describe('OCR’s Languages on this server box on its settings page', () => {
  it('is drawn again after a Save, never for an unsaved tick', async () => {
    const user = show();
    expect(
      await within(await box()).findByText('Polish is ticked but isn’t installed'),
    ).toBeDefined();
    const before = asked();

    await user.click((await form()).getByRole('checkbox', { name: 'Polish' }));
    await user.click((await form()).getByRole('checkbox', { name: 'English' }));
    expect(screen.getByText('1 unsaved change')).toBeDefined();
    expect(asked()).toBe(before);
    expect(within(await box()).getByText('Polish is ticked but isn’t installed')).toBeDefined();

    api.answers.set(saveSettings, { status: 200, body: settingsAnswer(['eng']) });
    api.answers.set(languagesCall, { status: 200, body: languagesAnswer([]) });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await within(await box()).findByText('All fine')).toBeDefined();
    expect(asked()).toBeGreaterThan(before);
  });

  it('says “Couldn’t load” when the worker can’t answer, and the form still saves', async () => {
    api.answers.set(languagesCall, {
      status: 502,
      body: { code: 'plugin_call_failed', detail: 'OCR couldn’t answer.' },
    });
    const user = show();

    expect(await within(await box()).findByText('Couldn’t load')).toBeDefined();
    await user.click((await form()).getByRole('checkbox', { name: 'German' }));
    api.answers.set(saveSettings, { status: 200, body: settingsAnswer(['deu', 'pol']) });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('OCR settings saved')).toBeDefined();
    expect(api.calls.find(({ call }) => call === saveSettings)?.body).toEqual({
      settings: { languages: ['deu', 'pol'] },
    });
  });
});
