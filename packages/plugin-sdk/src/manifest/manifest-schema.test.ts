import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';

import { checkManifest } from './index.js';
import { manifestSchema } from './manifest-schema.js';

const hello = {
  name: 'hello',
  version: '1.0.0',
  displayName: 'Hello',
  paperstack: '^0.9.0',
  scopes: ['documents:read'],
  events: [],
};

/** `count` copies of `entry`, each with its own key. */
const keyed = (count: number, entry: object) =>
  Array.from({ length: count }, (_, index) => ({ ...entry, key: `e${String(index)}` }));

/** Manifests that pass every rule. */
const good: Record<string, unknown> = {
  'the smallest manifest': hello,
  'every field': {
    $schema: './node_modules/@octabyte-io/paperstack-plugin-sdk/manifest.schema.json',
    ...hello,
    description: 'Says hello.',
    settings: [{ key: 'greeting', type: 'text', label: 'Greeting' }],
    jobs: [{ key: 'say-hello', label: 'Say hello' }],
    commands: [
      {
        key: 'hello-all',
        label: 'Say hello to all',
        description: 'Says hello to every document.',
        job: 'say-hello',
        input: { loud: true },
        confirm: 'Say hello to every document?',
      },
    ],
  },
  'calls of both kinds, with and without needs': {
    ...hello,
    calls: [
      { key: 'hello', label: 'Say hello', kind: 'read' },
      { key: 'greet', label: 'Greet', kind: 'read', needs: 'documents.view' },
      { key: 'retag', label: 'Re-tag', kind: 'change' },
      { key: 'clean', label: 'Clean up tags', kind: 'change', needs: 'tags.manage' },
    ],
  },
  'a ui block at every point': {
    ...hello,
    calls: [
      { key: 'hello', label: 'Say hello', kind: 'read' },
      { key: 'retag', label: 'Re-tag', kind: 'change' },
    ],
    ui: {
      file: 'dist/ui.js',
      css: 'dist/ui.css',
      toolbar: [{ key: 'hello', label: 'Say hello', icon: 'hand', call: 'hello' }],
      actions: [
        { key: 'retag', label: 'Re-tag', icon: 'tag', call: 'retag', confirm: 'Re-tag it?' },
      ],
      sections: [{ key: 'reason', title: 'Hello', call: 'hello' }],
    },
  },
  'tabs, fact lines, list actions, row menu and settings section, with settings calls': {
    ...hello,
    jobs: [{ key: 'say-hello', label: 'Say hello' }],
    calls: [
      { key: 'hello', label: 'Say hello', kind: 'read', where: 'document' },
      { key: 'rules', label: 'Rules', kind: 'read', where: 'settings' },
    ],
    ui: {
      file: 'dist/ui.js',
      tabs: [{ key: 'history', title: 'History', call: 'hello' }],
      facts: [{ key: 'said', label: 'Said', call: 'hello' }],
      listActions: [
        { key: 'hello-many', label: 'Say hello', icon: 'hand', job: 'say-hello' },
        {
          key: 'hello-loud',
          label: 'Shout',
          icon: 'hand',
          job: 'say-hello',
          confirm: 'Shout?',
          needs: 'tags.manage',
        },
      ],
      rowMenu: [{ key: 'hello-row', label: 'Say hello', icon: 'hand', call: 'hello' }],
      settingsSections: [{ key: 'rules', title: 'Hello', call: 'rules' }],
    },
  },
  'facts, list actions and row-menu items with no file': {
    ...hello,
    jobs: [{ key: 'say-hello', label: 'Say hello' }],
    calls: [{ key: 'hello', label: 'Say hello', kind: 'read' }],
    ui: {
      facts: [{ key: 'said', label: 'Said', call: 'hello' }],
      listActions: [{ key: 'hello-many', label: 'Say hello', icon: 'hand', job: 'say-hello' }],
      rowMenu: [{ key: 'hello-row', label: 'Say hello', icon: 'hand', call: 'hello' }],
    },
  },
  'a ui block of buttons with no file': {
    ...hello,
    calls: [{ key: 'hello', label: 'Say hello', kind: 'read' }],
    ui: { toolbar: [{ key: 'hello', label: 'Say hello', icon: 'hand', call: 'hello' }] },
  },
  'a job with no command': { ...hello, jobs: [{ key: 'say-hello', label: 'Say hello' }] },
  'an experimental list, naming a feature PaperStack does not know': {
    ...hello,
    experimental: ['graduated.feature'],
  },
  'no scopes and no events': { ...hello, scopes: [], events: [] },
  'a setting of every kind, with every limit': {
    ...hello,
    settings: [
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
        multiline: true,
      },
      { key: 'pages', type: 'number', label: 'Pages', default: 10, min: 1, max: 99, integer: true },
      { key: 'loud', type: 'toggle', label: 'Loud', default: false },
      {
        key: 'language',
        type: 'select',
        label: 'Language',
        default: 'en',
        options: [{ value: 'en', label: 'English' }],
      },
      { key: 'apiKey', type: 'secret', label: 'API key', required: true },
    ],
  },
  'a name of 3 letters': { ...hello, name: 'abc' },
  'a name of 40 letters': { ...hello, name: 'a'.repeat(40) },
  'a name with dashes and digits': { ...hello, name: 'auto-tag-2' },
  'a prerelease version': { ...hello, version: '1.2.0-beta.1' },
  'a version with build data': { ...hello, version: '1.2.0+build.5' },
  'a two-sided range': { ...hello, paperstack: '>=0.9.0 <0.10.0' },
  'an x range or another': { ...hello, paperstack: '0.9.x || ^1.0.0' },
  'a hyphen range': { ...hello, paperstack: '0.9.0 - 1.0.0' },
  'no needed plugins': { ...hello, requires: {} },
  'needed plugins with every kind of range': {
    ...hello,
    requires: {
      'auto-tag': '>=1.0.0',
      ocr: '^1.2.0',
      'face-blur': '>=1.0.0 <2.0.0',
      'image-tools': '1.x || 2.x',
      summaries: '*',
    },
  },
  'needed plugins with prerelease ranges': {
    ...hello,
    requires: { ocr: '>=1.2.0-beta.1', 'auto-tag': '^2.0.0-0 || 1.0.0-rc.2 - 1.0.0' },
  },
  'a document event under documents:read': { ...hello, events: ['document.created'] },
  'an event naming the version it hears': { ...hello, events: ['document.moved@1'] },
  'a document event under a write scope': {
    ...hello,
    scopes: ['tags:write'],
    events: ['document.created', 'version.created'],
  },
  'a folder event under trash:delete': {
    ...hello,
    scopes: ['trash:delete'],
    events: ['folder.moved'],
  },
  'people and organization events under team:read': {
    ...hello,
    scopes: ['team:read'],
    events: ['membership.created', 'invite.created', 'organization.updated'],
  },
  'every scope': {
    ...hello,
    scopes: [
      'documents:read',
      'documents:write',
      'folders:write',
      'tags:write',
      'fields:write',
      'access:write',
      'trash:delete',
      'team:read',
      'audit:read',
    ],
  },
};

/** Manifests each rule refuses. */
const bad: Record<string, unknown> = {
  'not an object': ['hello'],
  null: null,
  'an unknown field such as scope': { ...hello, scope: ['documents:read'] },
  'no name': { ...hello, name: undefined },
  'no events': { ...hello, events: undefined },
  'a name of 1 letter': { ...hello, name: 'a' },
  'a name of 41 letters': { ...hello, name: 'a'.repeat(41) },
  'a name with capitals': { ...hello, name: 'Hello' },
  'a name with an underscore': { ...hello, name: 'hello_world' },
  'a name starting with a digit': { ...hello, name: '1hello' },
  'a name ending in a dash': { ...hello, name: 'hello-' },
  'a name with a double dash': { ...hello, name: 'hello--world' },
  'a version with two parts': { ...hello, version: '1.0' },
  'a version with a leading zero': { ...hello, version: '01.0.0' },
  'a version starting with v': { ...hello, version: 'v1.0.0' },
  'an empty display name': { ...hello, displayName: '' },
  'a description that is no text': { ...hello, description: 3 },
  'a range that is no range': { ...hello, paperstack: 'latest' },
  'an empty range': { ...hello, paperstack: '' },
  'an unknown scope': { ...hello, scopes: ['documents:raed'] },
  'a scope twice': { ...hello, scopes: ['documents:read', 'documents:read'] },
  'scopes that are no list': { ...hello, scopes: 'documents:read' },
  'an unknown event': { ...hello, events: ['document.creatd'] },
  'an event twice': { ...hello, events: ['document.created', 'document.created'] },
  'an event naming a version not sent': { ...hello, events: ['document.moved@9'] },
  'a people event naming its version without team:read': {
    ...hello,
    events: ['membership.created@2'],
  },
  'a document event without a scope that reads documents': {
    ...hello,
    scopes: ['team:read'],
    events: ['document.created'],
  },
  'a people event without team:read': { ...hello, events: ['membership.created'] },
  'requires that is no map': { ...hello, requires: ['auto-tag'] },
  'a needed plugin that is no plugin name': { ...hello, requires: { Auto_Tag: '>=1.0.0' } },
  'a needed plugin with a name of 41 letters': { ...hello, requires: { ['a'.repeat(41)]: '*' } },
  'a needed plugin with a range that is no range': { ...hello, requires: { ocr: 'latest' } },
  'a needed plugin with a range that is no text': { ...hello, requires: { ocr: 1 } },
  'settings that are no list': { ...hello, settings: { greeting: 'Hello' } },
  'a setting of an unknown type': {
    ...hello,
    settings: [{ key: 'tags', type: 'list', label: 'Tags' }],
  },
  'a setting with a key that is not camelCase': {
    ...hello,
    settings: [{ key: 'page-count', type: 'number', label: 'Pages' }],
  },
  'a setting with no label': { ...hello, settings: [{ key: 'pages', type: 'number' }] },
  'a setting with a label over 80 characters': {
    ...hello,
    settings: [{ key: 'pages', type: 'number', label: 'a'.repeat(81) }],
  },
  'a limit on the wrong kind': {
    ...hello,
    settings: [{ key: 'greeting', type: 'text', label: 'Greeting', min: 3 }],
  },
  'a secret with a default': {
    ...hello,
    settings: [{ key: 'apiKey', type: 'secret', label: 'API key', default: 'abc' }],
  },
  'a required toggle': {
    ...hello,
    settings: [{ key: 'loud', type: 'toggle', label: 'Loud', required: true }],
  },
  'a select with no options': {
    ...hello,
    settings: [{ key: 'language', type: 'select', label: 'Language', options: [] }],
  },
  'more than 50 settings': {
    ...hello,
    settings: Array.from({ length: 51 }, (_, index) => ({
      key: `s${String(index)}`,
      type: 'toggle',
      label: 'A toggle',
    })),
  },
  'jobs that are no list': { ...hello, jobs: { 'say-hello': 'Say hello' } },
  'a job key with capitals': { ...hello, jobs: [{ key: 'SayHello', label: 'Say hello' }] },
  'a job with no label': { ...hello, jobs: [{ key: 'say-hello' }] },
  'a job with a label over 80 characters': {
    ...hello,
    jobs: [{ key: 'say-hello', label: 'a'.repeat(81) }],
  },
  'more than 20 jobs': {
    ...hello,
    jobs: Array.from({ length: 21 }, (_, index) => ({ key: `j${String(index)}`, label: 'A job' })),
  },
  'a command with no job': {
    ...hello,
    jobs: [{ key: 'say-hello', label: 'Say hello' }],
    commands: [{ key: 'hello-all', label: 'Hello all', description: 'Says hello.' }],
  },
  'a command with a label over 40 characters': {
    ...hello,
    jobs: [{ key: 'say-hello', label: 'Say hello' }],
    commands: [
      { key: 'hello-all', label: 'a'.repeat(41), description: 'Says hello.', job: 'say-hello' },
    ],
  },
  'a command with a description over 200 characters': {
    ...hello,
    jobs: [{ key: 'say-hello', label: 'Say hello' }],
    commands: [
      { key: 'hello-all', label: 'Hello all', description: 'a'.repeat(201), job: 'say-hello' },
    ],
  },
  'a command with an unknown property': {
    ...hello,
    jobs: [{ key: 'say-hello', label: 'Say hello' }],
    commands: [
      { key: 'hello-all', label: 'Hello all', description: 'Hi.', job: 'say-hello', icon: 'x' },
    ],
  },
  'more than 10 commands': {
    ...hello,
    jobs: [{ key: 'say-hello', label: 'Say hello' }],
    commands: Array.from({ length: 11 }, (_, index) => ({
      key: `c${String(index)}`,
      label: 'Hello',
      description: 'Says hello.',
      job: 'say-hello',
    })),
  },
  'calls that are no list': { ...hello, calls: { hello: 'Say hello' } },
  'a call with a label over 40 characters': {
    ...hello,
    calls: [{ key: 'hello', label: 'a'.repeat(41), kind: 'read' }],
  },
  'a call with no kind': { ...hello, calls: [{ key: 'hello', label: 'Say hello' }] },
  'a call of an unknown kind': {
    ...hello,
    calls: [{ key: 'hello', label: 'Say hello', kind: 'write' }],
  },
  'a call needing an unknown action': {
    ...hello,
    calls: [{ key: 'retag', label: 'Re-tag', kind: 'change', needs: 'tags.destroy' }],
  },
  // Settings → System is PaperStack's own admin tool: no plugin may ask for its action.
  'a call needing system.view': {
    ...hello,
    calls: [{ key: 'queues', label: 'Queues', kind: 'change', needs: 'system.view' }],
  },
  'a read call needing more than documents.view': {
    ...hello,
    calls: [{ key: 'hello', label: 'Say hello', kind: 'read', needs: 'documents.edit' }],
  },
  'a call key with capitals': {
    ...hello,
    calls: [{ key: 'SayHello', label: 'Say hello', kind: 'read' }],
  },
  'a call with an unknown property': {
    ...hello,
    calls: [{ key: 'hello', label: 'Say hello', kind: 'read', icon: 'hand' }],
  },
  'a ui block that is no object': { ...hello, ui: [] },
  'an unknown extension point': { ...hello, ui: { widgets: [] } },
  'two toolbar buttons': {
    ...hello,
    ui: {
      toolbar: [
        { key: 'one', label: 'One', icon: 'hand', call: 'hello' },
        { key: 'two', label: 'Two', icon: 'hand', call: 'hello' },
      ],
    },
  },
  'six menu items': {
    ...hello,
    ui: {
      actions: keyed(6, { label: 'Hello', icon: 'hand', call: 'hello' }),
    },
  },
  'two sections': {
    ...hello,
    ui: {
      file: 'dist/ui.js',
      sections: [
        { key: 'one', title: 'One' },
        { key: 'two', title: 'Two' },
      ],
    },
  },
  'a button with an unknown icon': {
    ...hello,
    ui: { toolbar: [{ key: 'hello', label: 'Hi', icon: 'waving-hand', call: 'hello' }] },
  },
  'a button label over 40 characters': {
    ...hello,
    ui: { toolbar: [{ key: 'hello', label: 'a'.repeat(41), icon: 'hand', call: 'hello' }] },
  },
  'a section title over 40 characters': {
    ...hello,
    ui: { file: 'dist/ui.js', sections: [{ key: 'hello', title: 'a'.repeat(41) }] },
  },
  'an experimental field that is no list of names': { ...hello, experimental: [1] },
  'a button with no call': {
    ...hello,
    ui: { toolbar: [{ key: 'hello', label: 'Hi', icon: 'hand' }] },
  },
  'a button with an unknown property': {
    ...hello,
    ui: { toolbar: [{ key: 'hello', label: 'Hi', icon: 'hand', call: 'hello', who: 'all' }] },
  },
  'a section with no file': { ...hello, ui: { sections: [{ key: 'hello', title: 'Hello' }] } },
  'a tab with no file': { ...hello, ui: { tabs: [{ key: 'hello', title: 'Hello' }] } },
  'a settings section with no file': {
    ...hello,
    ui: { settingsSections: [{ key: 'hello', title: 'Hello' }] },
  },
  'a call with an unknown where': {
    ...hello,
    calls: [{ key: 'hello', label: 'Say hello', kind: 'read', where: 'admin' }],
  },
  'two tabs': {
    ...hello,
    ui: {
      file: 'dist/ui.js',
      tabs: [
        { key: 'one', title: 'One' },
        { key: 'two', title: 'Two' },
      ],
    },
  },
  'four fact lines': {
    ...hello,
    ui: {
      facts: keyed(4, { label: 'Fact', call: 'hello' }),
    },
  },
  'three list actions': {
    ...hello,
    ui: {
      listActions: keyed(3, { label: 'Hello', icon: 'hand', job: 'say-hello' }),
    },
  },
  'four row-menu items': {
    ...hello,
    ui: {
      rowMenu: keyed(4, { label: 'Hello', icon: 'hand', call: 'hello' }),
    },
  },
  'two settings sections': {
    ...hello,
    ui: {
      file: 'dist/ui.js',
      settingsSections: [
        { key: 'one', title: 'One' },
        { key: 'two', title: 'Two' },
      ],
    },
  },
  'a fact line with no call': {
    ...hello,
    ui: { facts: [{ key: 'said', label: 'Said' }] },
  },
  'a list action with an input': {
    ...hello,
    ui: {
      listActions: [
        { key: 'hello-many', label: 'Hi', icon: 'hand', job: 'say-hello', input: { all: true } },
      ],
    },
  },
  'a list action needing an unknown action': {
    ...hello,
    ui: {
      listActions: [
        { key: 'hello-many', label: 'Hi', icon: 'hand', job: 'say-hello', needs: 'tags.destroy' },
      ],
    },
  },
};

/** `manifest` as `JSON.parse` would give it: fields set to `undefined` are left out. */
const asRead = (manifest: unknown): unknown => JSON.parse(JSON.stringify(manifest)) as unknown;

describe('the manifest JSON Schema', () => {
  const validate = new Ajv({ strict: true }).compile(manifestSchema());

  it.each(Object.entries(good))('passes %s, as the manifest check does', (_, manifest) => {
    expect(validate(asRead(manifest))).toBe(true);
    expect(checkManifest(asRead(manifest)).ok).toBe(true);
  });

  it.each(Object.entries(bad))('refuses %s, as the manifest check does', (_, manifest) => {
    expect(validate(asRead(manifest))).toBe(false);
    expect(checkManifest(asRead(manifest)).ok).toBe(false);
  });

  it('gives an editor the length hints for job and command labels and command descriptions', () => {
    const { jobs, commands } = manifestSchema().properties;
    const job = jobs.items as { properties: { label: object } };
    const command = commands.items as { properties: Record<string, object> };

    expect(jobs).toMatchObject({ type: 'array', maxItems: 20 });
    expect(commands).toMatchObject({ type: 'array', maxItems: 10 });
    expect(job.properties.label).toMatchObject({ type: 'string', minLength: 1, maxLength: 80 });
    expect(command.properties.label).toMatchObject({ minLength: 1, maxLength: 40 });
    expect(command.properties.description).toMatchObject({ minLength: 1, maxLength: 200 });
    expect(command.properties.confirm).toMatchObject({ minLength: 1, maxLength: 300 });
  });

  it('gives an editor the name and range rules for each needed plugin', () => {
    expect(manifestSchema().properties.requires).toMatchObject({
      type: 'object',
      propertyNames: { minLength: 2, maxLength: 40, pattern: '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' },
      additionalProperties: {
        type: 'string',
        pattern: manifestSchema().properties.paperstack.pattern,
      },
    });
  });

  it('is the file the package publishes, made from the same rules (vitest -u writes it)', async () => {
    await expect(`${JSON.stringify(manifestSchema(), null, 2)}\n`).toMatchFileSnapshot(
      '../../manifest.schema.json',
    );
  });
});
