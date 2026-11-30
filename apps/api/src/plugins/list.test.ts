import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { RecordingLogger } from '../testing/recording-logger.js';
import { startUploadHarness } from '../testing/upload-harness.js';
import { paperstackVersion } from '../version.js';

/** The running PaperStack's version, as the root and api `package.json` give it. */
const running = paperstackVersion;

const hello = {
  name: 'hello',
  displayName: 'Hello',
  description: "Says hello in the worker's log when it is installed, turned on and turned off.",
  version: '1.0.0',
  paperstack: '^1.0.0',
  scopes: ['documents:read'],
  events: [],
  commands: [],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'yes',
  adds: [
    {
      point: 'document.toolbar',
      key: 'say-hello',
      label: 'Say hello',
      seenFrom: 'viewer',
      level: 'view',
    },
  ],
  settingsSection: null,
  state: 'available',
  runs: false,
  installed: null,
  problems: [],
};

const autoTag = {
  name: 'auto-tag',
  displayName: 'Auto-tag by file type',
  description:
    'Tags each new document and new version by its file type: PDF, Image, Word, Spreadsheet or Text.',
  version: '1.0.0',
  paperstack: '^1.0.0',
  scopes: ['documents:write', 'tags:write'],
  events: ['document.created', 'version.created', 'document.deleted'],
  commands: [
    {
      key: 'tag-existing',
      label: 'Tag existing documents',
      description: 'Tags every document already here by its file type, as new ones are tagged.',
      confirm:
        'Every document already here gets the tag of its file type. Tags it already has stay. This can take a while for a big library.',
    },
  ],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'yes',
  adds: [
    { point: 'document.toolbar', key: 'retag', label: 'Re-tag', seenFrom: 'member', level: 'edit' },
    {
      point: 'document.actions',
      key: 'retag-menu',
      label: 'Re-tag',
      seenFrom: 'member',
      level: 'edit',
    },
    {
      point: 'document.sections',
      key: 'reason',
      label: 'Auto-tag',
      seenFrom: 'viewer',
      level: 'view',
    },
    {
      point: 'document.tabs',
      key: 'history',
      label: 'Auto-tag history',
      seenFrom: 'viewer',
      level: 'view',
    },
    {
      point: 'document.facts',
      key: 'tagged',
      label: 'Auto-tagged',
      seenFrom: 'viewer',
      level: 'view',
    },
    {
      point: 'document.list.actions',
      key: 'retag-many',
      label: 'Re-tag',
      seenFrom: 'member',
      level: 'edit',
    },
    {
      point: 'document.row-menu',
      key: 'retag-row',
      label: 'Re-tag',
      seenFrom: 'member',
      level: 'edit',
    },
    { point: 'settings.sections', key: 'rules', label: 'Auto-tag', seenFrom: 'admin', level: null },
  ],
  settingsSection: {
    key: 'rules',
    title: 'Auto-tag',
    call: 'rules',
    settingsCalls: ['rules', 'clear-history'],
    file: expect.stringMatching(/^\/api\/v1\/plugins\/auto-tag\/ui\/[0-9a-f]{64}\.js$/u) as string,
    css: null,
    frame: null,
  },
  state: 'available',
  runs: false,
  installed: null,
  problems: [],
};

const tooNew = {
  name: 'too-new',
  displayName: 'Too New',
  description: null,
  version: '2.0.0',
  paperstack: '>=99',
  scopes: ['team:read'],
  events: ['membership.created'],
  commands: [
    {
      key: 'sync-team',
      label: 'Sync the team',
      description: 'Copies everyone in the team to the address book.',
      confirm: null,
    },
  ],
  requires: [],
  unmetNeeds: [],
  neededBy: [],
  official: 'no',
  adds: [],
  settingsSection: null,
  state: 'doesnt_fit',
  runs: false,
  installed: null,
  problems: [`Too New needs PaperStack >=99, this is ${running}.`],
};

describe('GET /api/v1/plugins', () => {
  let harness: Awaited<ReturnType<typeof startUploadHarness>>;
  const logger = new RecordingLogger();
  const folder = TestPluginsFolder.make();

  beforeAll(async () => {
    await folder.addHello();
    await folder.addAutoTag('auto-tag', { neverInstalled: true });
    await folder.add('too-new-folder', {
      manifest: testManifest('too-new', {
        displayName: 'Too New',
        version: '2.0.0',
        paperstack: '>=99',
        scopes: ['team:read'],
        events: ['membership.created'],
        jobs: [{ key: 'sync', label: 'Sync' }],
        commands: [
          {
            key: 'sync-team',
            label: 'Sync the team',
            description: 'Copies everyone in the team to the address book.',
            job: 'sync',
          },
        ],
      }),
    });
    await folder.add('garbled', { manifest: '{ "name": "garbled", ' });
    await folder.add('typos', {
      manifest: testManifest('typos', { scope: ['documents:read'], version: 'one' }),
      packageJson: { main: 'dist/index.js' },
    });
    await folder.add('no-manifest', { manifest: null, packageJson: null });
    await folder.add('no-journal', {
      manifest: testManifest('no-journal'),
      files: { 'migrations/0000_notes.sql': 'CREATE TABLE "notes" ("id" integer);' },
    });
    await folder.add('lost-migration', {
      manifest: testManifest('lost-migration'),
      files: {
        'migrations/meta/_journal.json': JSON.stringify({
          entries: [{ idx: 0, version: '7', when: 1, tag: '0000_notes', breakpoints: true }],
        }),
      },
    });
    await folder.add('twin-a', { manifest: testManifest('twin') });
    await folder.add('twin-b', { manifest: testManifest('twin', { version: '2.0.0' }) });
    harness = await startUploadHarness({ logger, env: { PLUGINS_PATH: folder.path } });
  });

  afterAll(async () => {
    await harness.stop();
  });

  async function get(path: string, cookie = harness.cookie) {
    const response = await fetch(`${harness.url}/api/v1/plugins${path}`, { headers: { cookie } });
    return { status: response.status, body: await response.json() };
  }

  it('lists available and not-fitting plugins by name, and every unreadable folder with all its problems', async () => {
    expect(await get('')).toEqual({
      status: 200,
      body: {
        paperstackVersion: running,
        plugins: [autoTag, hello, tooNew],
        unreadable: [
          { folder: 'garbled', problems: ['manifest.json is not valid JSON'] },
          { folder: 'lost-migration', problems: ['migrations/0000_notes.sql is missing'] },
          {
            folder: 'no-journal',
            problems: ['migrations/meta/_journal.json is missing or not valid JSON'],
          },
          {
            folder: 'no-manifest',
            problems: ['package.json is missing', 'manifest.json is missing'],
          },
          { folder: 'twin-a', problems: ['Two plugins are named twin'] },
          { folder: 'twin-b', problems: ['Two plugins are named twin'] },
          {
            folder: 'typos',
            problems: [
              '"main" points at dist/index.js, which is missing',
              '"scope" is not a manifest field',
              '"version" must be a semantic version, such as 1.2.0 or 1.2.0-beta.1',
            ],
          },
        ],
        kept: [],
      },
    });
  });

  it("answers one plugin's details by its name", async () => {
    expect(await get('/too-new')).toEqual({ status: 200, body: tooNew });
    expect(await get('/auto-tag')).toEqual({ status: 200, body: autoTag });
  });

  it('answers 404 plugin_not_found for a name no readable plugin has', async () => {
    for (const name of ['nope', 'twin', 'garbled']) {
      expect(await get(`/${name}`)).toMatchObject({
        status: 404,
        body: { code: 'plugin_not_found' },
      });
    }
  });

  it('answers 400 validation_failed for a value no plugin name can be', async () => {
    for (const name of ['NOT A NAME', 'a', 'ends-with-']) {
      expect(await get(`/${encodeURIComponent(name)}`)).toMatchObject({
        status: 400,
        body: { code: 'validation_failed', errors: [{ field: 'name' }] },
      });
    }
  });

  it('logs each folder that can’t be read and each plugin that doesn’t fit, with its reasons', () => {
    const warnings = logger.at('warn');

    expect(warnings).toEqual(
      expect.arrayContaining([
        'The plugin folder garbled can’t be read: manifest.json is not valid JSON',
        'The plugin folder twin-a can’t be read: Two plugins are named twin',
        'The plugin folder twin-b can’t be read: Two plugins are named twin',
        'The plugin folder no-manifest can’t be read: package.json is missing; manifest.json is missing',
        `Too New needs PaperStack >=99, this is ${running}.`,
      ]),
    );
    expect(warnings.filter((line) => line.includes('hello') || line.includes('auto-tag'))).toEqual(
      [],
    );
  });
});
