import { describe, expect, it } from 'vitest';

import { checkManifest } from './index.js';

const hello = {
  name: 'hello',
  version: '1.0.0',
  displayName: 'Hello',
  paperstack: '^0.9.0',
  scopes: [],
  events: [],
};

/** One setting of every kind, each with every limit its kind allows. */
const everyKind = [
  {
    key: 'greeting',
    type: 'text',
    label: 'Greeting',
    help: 'What Hello says.',
    required: true,
    default: 'Hello',
    minLength: 2,
    maxLength: 20,
    pattern: '^[A-Z]',
    patternMessage: 'Start with a capital letter',
    multiline: false,
  },
  {
    key: 'pages',
    type: 'number',
    label: 'Pages',
    default: 10,
    min: 10,
    max: 100,
    integer: true,
  },
  { key: 'loud', type: 'toggle', label: 'Loud', help: 'Says it louder.', default: true },
  {
    key: 'language',
    type: 'select',
    label: 'Language',
    required: true,
    default: 'en',
    options: [
      { value: 'en', label: 'English' },
      { value: 'de', label: 'German' },
    ],
  },
  {
    key: 'languages',
    type: 'multi_select',
    label: 'Languages',
    help: 'The languages your documents are written in.',
    required: true,
    max: 2,
    default: ['eng', 'deu'],
    options: [
      { value: 'eng', label: 'English' },
      { value: 'deu', label: 'German' },
      { value: 'fra', label: 'French' },
    ],
  },
  {
    key: 'apiKey',
    type: 'secret',
    label: 'API key',
    help: 'From your account page.',
    required: true,
  },
];

/** Two options, for a `choices` setting. */
const twoLanguages = [
  { value: 'eng', label: 'English' },
  { value: 'deu', label: 'German' },
];

/** The problems `checkManifest` finds in a manifest with `settings`. */
function problemsOf(settings: unknown): readonly string[] {
  const answer = checkManifest({ ...hello, settings });
  return answer.ok ? [] : answer.problems;
}

/** A setting of `type` keyed `key`, with `fields` added. */
const setting = (key: string, type: string, fields: Record<string, unknown> = {}) => ({
  key,
  type,
  label: 'A label',
  ...fields,
});

describe('the settings list in a manifest', () => {
  it('takes a list with every kind and every limit, keeping it as written', () => {
    expect(checkManifest({ ...hello, settings: everyKind })).toEqual({
      ok: true,
      warnings: [],
      manifest: { ...hello, settings: everyKind },
    });
  });

  it('takes the smallest setting of each kind, and an empty list', () => {
    const withOptions = new Set(['select', 'multi_select']);
    const smallest = ['text', 'number', 'toggle', 'select', 'multi_select', 'secret'].map((type) =>
      setting(
        `a${type.replace('_', '')}`,
        type,
        withOptions.has(type) ? { options: [{ value: 'a', label: 'A' }] } : {},
      ),
    );

    expect(problemsOf(smallest)).toEqual([]);
    expect(problemsOf([])).toEqual([]);
  });

  it.each([
    ['not a list', { greeting: 'Hello' }, ['"settings" must be a list of settings']],
    ['a setting that is no object', ['greeting'], ['Setting 1 must be an object']],
    [
      'a key that is not camelCase',
      [setting('Page-count', 'number')],
      [
        'Setting `Page-count`: "key" must be camelCase: a lowercase letter, then letters and digits',
      ],
    ],
    [
      'a key used twice',
      [setting('pages', 'number'), setting('pages', 'text')],
      ['Setting `pages`: "key" is used by an earlier setting'],
    ],
    [
      'an unknown type',
      [setting('pages', 'list')],
      ['Setting `pages`: "type" must be text, number, toggle, select, multi_select or secret'],
    ],
    ['no key', [{ type: 'text', label: 'Pages' }], ['Setting 1: "key" is missing']],
    ['no label', [{ key: 'pages', type: 'number' }], ['Setting `pages`: "label" is missing']],
    [
      'an unknown property',
      [setting('pages', 'number', { maximum: 3 })],
      ['Setting `pages`: "maximum" is not a property of a number setting'],
    ],
    [
      'a limit on the wrong kind',
      [setting('pages', 'text', { min: 3 })],
      ['Setting `pages`: "min" is not a property of a text setting'],
    ],
    [
      'a label over 80 characters',
      [setting('pages', 'number', { label: 'a'.repeat(81) })],
      ['Setting `pages`: "label" must be 1 to 80 characters'],
    ],
    [
      'an empty label',
      [setting('pages', 'number', { label: '' })],
      ['Setting `pages`: "label" must be 1 to 80 characters'],
    ],
    [
      'help over 300 characters',
      [setting('pages', 'number', { help: 'a'.repeat(301) })],
      ['Setting `pages`: "help" must be one line of at most 300 characters'],
    ],
    [
      'help over two lines',
      [setting('pages', 'number', { help: 'One.\nTwo.' })],
      ['Setting `pages`: "help" must be one line of at most 300 characters'],
    ],
    [
      'required that is no true or false',
      [setting('pages', 'number', { required: 'yes' })],
      ['Setting `pages`: "required" must be true or false'],
    ],
    [
      'a default below min',
      [setting('pages', 'number', { min: 10, default: 5 })],
      ['Setting `pages`: default 5 is below min 10'],
    ],
    [
      'a default above max',
      [setting('pages', 'number', { max: 10, default: 50 })],
      ['Setting `pages`: default 50 is above max 10'],
    ],
    [
      'a default that is not a whole number',
      [setting('pages', 'number', { integer: true, default: 2.5 })],
      ['Setting `pages`: default 2.5 is not a whole number'],
    ],
    [
      'a number default that is no number',
      [setting('pages', 'number', { default: '5' })],
      ['Setting `pages`: "default" must be a number'],
    ],
    [
      'min above max',
      [setting('pages', 'number', { min: 10, max: 5 })],
      ['Setting `pages`: min 10 is above max 5'],
    ],
    [
      'minLength above maxLength',
      [setting('greeting', 'text', { minLength: 10, maxLength: 5 })],
      ['Setting `greeting`: minLength 10 is above maxLength 5'],
    ],
    [
      'a negative minLength',
      [setting('greeting', 'text', { minLength: -1 })],
      ['Setting `greeting`: "minLength" must be a whole number, 0 or more'],
    ],
    [
      'a text default shorter than minLength',
      [setting('greeting', 'text', { minLength: 3, default: 'Hi' })],
      ['Setting `greeting`: default "Hi" is shorter than minLength 3'],
    ],
    [
      'a text default longer than maxLength',
      [setting('greeting', 'text', { maxLength: 3, default: 'Hello' })],
      ['Setting `greeting`: default "Hello" is longer than maxLength 3'],
    ],
    [
      'an invalid pattern',
      [setting('greeting', 'text', { pattern: '^[A-Z', patternMessage: 'Start big' })],
      ['Setting `greeting`: "pattern" is not a valid regular expression'],
    ],
    [
      'a pattern without its message',
      [setting('greeting', 'text', { pattern: '^[A-Z]' })],
      ['Setting `greeting`: "pattern" needs a "patternMessage" to show when a value fails it'],
    ],
    [
      'a pattern message without a pattern',
      [setting('greeting', 'text', { patternMessage: 'Start big' })],
      ['Setting `greeting`: "patternMessage" needs a "pattern"'],
    ],
    [
      'a text default that fails the pattern',
      [setting('greeting', 'text', { pattern: '^[A-Z]', patternMessage: 'Big', default: 'hi' })],
      ['Setting `greeting`: default "hi" fails the pattern'],
    ],
    [
      'a select with no options',
      [setting('language', 'select', { options: [] })],
      ['Setting `language`: "options" must list at least one option'],
    ],
    [
      'a select with no options at all',
      [setting('language', 'select')],
      ['Setting `language`: "options" is missing'],
    ],
    [
      'a select with a value twice',
      [
        setting('language', 'select', {
          options: [
            { value: 'en', label: 'English' },
            { value: 'en', label: 'Englisch' },
          ],
        }),
      ],
      ['Setting `language`: option value "en" is used twice'],
    ],
    [
      'a select option with a number value',
      [setting('language', 'select', { options: [{ value: 1, label: 'One' }] })],
      ['Setting `language`: option 1\'s "value" must be text'],
    ],
    [
      'a select option with an extra property',
      [setting('language', 'select', { options: [{ value: 'en', label: 'English', flag: 'gb' }] })],
      ['Setting `language`: option 1\'s "flag" is not a property of an option'],
    ],
    [
      'a select default that is not an option',
      [
        setting('language', 'select', {
          options: [{ value: 'en', label: 'English' }],
          default: 'fr',
        }),
      ],
      ['Setting `language`: default "fr" is not one of its options'],
    ],
    [
      'a multi_select setting with no options',
      [setting('languages', 'multi_select', { options: [] })],
      ['Setting `languages`: "options" must list at least one option'],
    ],
    [
      'a multi_select setting with a value twice',
      [
        setting('languages', 'multi_select', {
          options: [
            { value: 'eng', label: 'English' },
            { value: 'eng', label: 'Englisch' },
          ],
        }),
      ],
      ['Setting `languages`: option value "eng" is used twice'],
    ],
    [
      'a multi_select max of 0',
      [setting('languages', 'multi_select', { options: twoLanguages, max: 0 })],
      ['Setting `languages`: "max" must be a whole number, 1 or more'],
    ],
    [
      'a multi_select max that is not whole',
      [setting('languages', 'multi_select', { options: twoLanguages, max: 1.5 })],
      ['Setting `languages`: "max" must be a whole number, 1 or more'],
    ],
    [
      'a multi_select max above the option count',
      [setting('languages', 'multi_select', { options: twoLanguages, max: 3 })],
      ['Setting `languages`: max 3 is above the number of options, 2'],
    ],
    [
      'a multi_select min',
      [setting('languages', 'multi_select', { options: twoLanguages, min: 1 })],
      ['Setting `languages`: "min" is not a property of a multi_select setting'],
    ],
    [
      'a multi_select default that is not a list',
      [setting('languages', 'multi_select', { options: twoLanguages, default: 'eng' })],
      ['Setting `languages`: "default" must be a list of option values'],
    ],
    [
      'a multi_select default with an item that is not an option',
      [setting('languages', 'multi_select', { options: twoLanguages, default: ['eng', 'pol'] })],
      ['Setting `languages`: default item "pol" is not one of its options'],
    ],
    [
      'a multi_select default with an item twice',
      [setting('languages', 'multi_select', { options: twoLanguages, default: ['eng', 'eng'] })],
      ['Setting `languages`: default item "eng" is used twice'],
    ],
    [
      'an empty choices default on a required setting',
      [
        setting('languages', 'multi_select', {
          options: twoLanguages,
          required: true,
          default: [],
        }),
      ],
      ['Setting `languages`: default must tick at least one option, as it is required'],
    ],
    [
      'a multi_select default longer than max',
      [
        setting('languages', 'multi_select', {
          options: twoLanguages,
          max: 1,
          default: ['eng', 'deu'],
        }),
      ],
      ['Setting `languages`: default lists 2 options, above max 1'],
    ],
    [
      'a secret with a default',
      [setting('apiKey', 'secret', { default: 'abc' })],
      ['Setting `apiKey`: a secret can’t have a default'],
    ],
    [
      'a secret with a format rule',
      [setting('apiKey', 'secret', { maxLength: 40 })],
      ['Setting `apiKey`: "maxLength" is not a property of a secret setting'],
    ],
    [
      'a required toggle',
      [setting('loud', 'toggle', { required: true })],
      ['Setting `loud`: a toggle can’t be required'],
    ],
    [
      'a toggle default that is no true or false',
      [setting('loud', 'toggle', { default: 'on' })],
      ['Setting `loud`: "default" must be true or false'],
    ],
    [
      'a list setting',
      [setting('tags', 'text', { default: ['a', 'b'] })],
      ['Setting `tags`: "default" must be text'],
    ],
  ])('refuses %s, naming the entry', (_, settings, problems) => {
    expect(problemsOf(settings)).toEqual(problems);
  });

  it('refuses more than 50 settings, and takes 50', () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) => setting(`s${String(index)}`, 'toggle'));

    expect(problemsOf(many(50))).toEqual([]);
    expect(problemsOf(many(51))).toEqual(['"settings" may list at most 50 settings']);
  });

  it('lists every problem of every entry at once', () => {
    expect(
      problemsOf([
        setting('pages', 'number', { min: 10, default: 5, step: 2 }),
        setting('loud', 'toggle', { required: true }),
      ]),
    ).toEqual([
      'Setting `pages`: "step" is not a property of a number setting',
      'Setting `pages`: default 5 is below min 10',
      'Setting `loud`: a toggle can’t be required',
    ]);
  });
});
