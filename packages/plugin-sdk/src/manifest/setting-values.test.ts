import { describe, expect, it } from 'vitest';

import type { PluginSetting } from './plugin-settings.js';
import { checkSettingsSave, runValueOf, settingsSaveSchema } from './setting-values.js';

/** A plugin's settings list, one of every kind with limits. */
const settings: PluginSetting[] = [
  {
    key: 'greeting',
    type: 'text',
    label: 'Greeting',
    minLength: 2,
    maxLength: 20,
    pattern: '^[A-Z]',
    patternMessage: 'Start the greeting with a capital letter',
  },
  { key: 'pages', type: 'number', label: 'Pages', min: 10, max: 100, integer: true },
  { key: 'ratio', type: 'number', label: 'Ratio' },
  { key: 'loud', type: 'toggle', label: 'Loud' },
  {
    key: 'language',
    type: 'select',
    label: 'Language',
    options: [
      { value: 'en', label: 'English' },
      { value: 'de', label: 'German' },
    ],
  },
  { key: 'apiKey', type: 'secret', label: 'API key', required: true },
];

const schema = settingsSaveSchema(settings);

/** Each problem a save of `values` has, as `key: message`. */
function problemsOf(values: unknown): string[] {
  const read = schema.safeParse(values);
  return read.success
    ? []
    : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);
}

describe('the save schema built from a settings list', () => {
  it('takes fitting values of every kind, and keeps them', () => {
    const values = {
      greeting: 'Hello',
      pages: 10,
      ratio: 0.5,
      loud: true,
      language: 'de',
      apiKey: 'k'.repeat(4096),
    };

    expect(schema.parse(values)).toEqual(values);
  });

  it('takes a save that leaves settings out, and null to clear one', () => {
    expect(schema.parse({})).toEqual({});
    expect(schema.parse({ greeting: null, apiKey: null })).toEqual({
      greeting: null,
      apiKey: null,
    });
  });

  it('reads empty or blank text as not set', () => {
    expect(schema.parse({ greeting: '  ', apiKey: '' })).toEqual({ greeting: null, apiKey: null });
  });

  it('refuses values of the wrong type, naming the setting by its label', () => {
    expect(
      problemsOf({ greeting: 3, pages: '12', loud: 'yes', language: 1, apiKey: false }),
    ).toEqual([
      'greeting: Greeting must be text',
      'pages: Pages must be a number',
      'loud: Loud must be on or off',
      'language: Language must be one of English, German',
      'apiKey: API key must be text',
    ]);
  });

  it('refuses values outside their limits', () => {
    expect(problemsOf({ greeting: 'H', pages: 5 })).toEqual([
      'greeting: Greeting must be at least 2 characters',
      'pages: Pages must be at least 10',
    ]);
    expect(problemsOf({ greeting: `H${'i'.repeat(20)}`, pages: 101 })).toEqual([
      'greeting: Greeting must be at most 20 characters',
      'pages: Pages must be at most 100',
    ]);
    expect(problemsOf({ pages: 12.5, apiKey: 'k'.repeat(4097) })).toEqual([
      'pages: Pages must be a whole number',
      'apiKey: API key must be at most 4,096 characters',
    ]);
  });

  it('refuses text that fails the pattern with the author’s message', () => {
    expect(problemsOf({ greeting: 'hello' })).toEqual([
      'greeting: Start the greeting with a capital letter',
    ]);
  });

  it('refuses a choice that is not among the options', () => {
    expect(problemsOf({ language: 'fr' })).toEqual([
      'language: Language must be one of English, German',
    ]);
  });

  it('refuses keys the plugin doesn’t list', () => {
    expect(problemsOf({ pages: 10, colour: 'red' })).toEqual([
      ': "colour" is not a setting of this plugin',
    ]);
  });
});

describe('checking a save of settings', () => {
  it('answers the values to save, blank text as null', () => {
    expect(checkSettingsSave(settings, { pages: 12, greeting: ' ' })).toEqual({
      ok: true,
      values: { pages: 12, greeting: null },
    });
  });

  it('lists every problem by key in the list’s order, unknown keys last', () => {
    expect(checkSettingsSave(settings, { colour: 'red', apiKey: '', pages: '12' })).toEqual({
      ok: false,
      problems: [
        { key: 'pages', message: 'Pages must be a number' },
        { key: 'apiKey', message: 'API key can’t be left empty' },
        { key: 'colour', message: '"colour" is not a setting of this plugin' },
      ],
    });
  });
});

describe('the value a run gets', () => {
  const [greeting, pages, , loud, , apiKey] = settings as [
    PluginSetting,
    PluginSetting,
    PluginSetting,
    PluginSetting,
    PluginSetting,
    PluginSetting,
  ];

  it('is the saved value while it fits', () => {
    expect(runValueOf(pages, 20)).toBe(20);
    expect(runValueOf(apiKey, 'key-1')).toBe('key-1');
  });

  it('is the default, false for a toggle, or missing while nothing that fits is saved', () => {
    expect(runValueOf({ ...pages, default: 50 } as PluginSetting, 5)).toBe(50);
    expect(runValueOf(loud, undefined)).toBe(false);
    expect(runValueOf(greeting, undefined)).toBeUndefined();
    expect(runValueOf(apiKey, '')).toBeUndefined();
  });
});

describe('a multi_select setting', () => {
  const languages: PluginSetting = {
    key: 'languages',
    type: 'multi_select',
    label: 'Languages',
    max: 2,
    options: [
      { value: 'eng', label: 'English' },
      { value: 'deu', label: 'German' },
      { value: 'fra', label: 'French' },
    ],
  };
  const required = { ...languages, required: true } as PluginSetting;
  const withDefault = { ...required, default: ['eng'] } as PluginSetting;

  it('is saved as a list in the options’ order, whatever order it was sent in', () => {
    expect(checkSettingsSave([languages], { languages: ['fra', 'eng'] })).toEqual({
      ok: true,
      values: { languages: ['eng', 'fra'] },
    });
  });

  it('saves an empty list as none ticked, and null as back to the default', () => {
    expect(checkSettingsSave([languages], { languages: [] })).toEqual({
      ok: true,
      values: { languages: [] },
    });
    expect(checkSettingsSave([withDefault], { languages: null })).toEqual({
      ok: true,
      values: { languages: null },
    });
  });

  it.each([
    ['no list', 'eng', 'Languages must be a list of its options'],
    [
      'an item that is not an option',
      ['eng', 'pol'],
      'Languages can’t hold "pol": pick from English, German, French',
    ],
    ['an item that is no text', [3], 'Languages must be a list of its options'],
    ['an item twice', ['eng', 'eng'], 'Languages lists "eng" twice'],
    ['more than max', ['eng', 'deu', 'fra'], 'Languages can have at most 2 ticked'],
  ])('refuses %s, naming the setting', (_, value, message) => {
    expect(checkSettingsSave([languages], { languages: value })).toEqual({
      ok: false,
      problems: [{ key: 'languages', message }],
    });
  });

  it('refuses an empty list when required, even with a default', () => {
    for (const setting of [required, withDefault]) {
      expect(checkSettingsSave([setting], { languages: [] })).toEqual({
        ok: false,
        problems: [{ key: 'languages', message: 'Languages needs at least one ticked' }],
      });
    }
  });

  it('gives a run the saved list in the options’ order', () => {
    expect(runValueOf(languages, ['eng', 'fra'])).toEqual(['eng', 'fra']);
    expect(runValueOf(languages, [])).toEqual([]);
  });

  it('leaves out saved items no longer among the options, keeping the rest', () => {
    expect(runValueOf(withDefault, ['deu', 'pol'])).toEqual(['deu']);
  });

  it('falls back to the default when nothing is left, else counts as missing', () => {
    expect(runValueOf(withDefault, ['pol'])).toEqual(['eng']);
    expect(runValueOf(withDefault, [])).toEqual(['eng']);
    expect(runValueOf(withDefault, undefined)).toEqual(['eng']);
    expect(runValueOf(languages, ['pol'])).toBeUndefined();
    expect(runValueOf(required, [])).toBeUndefined();
    expect(runValueOf(languages, undefined)).toBeUndefined();
  });
});
