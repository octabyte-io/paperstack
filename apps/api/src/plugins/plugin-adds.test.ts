import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addGreeter } from '../testing/call-plugins.js';
import {
  addExtensionPointsCheck,
  extensionPointsCheck,
} from '../testing/extension-points-plugin.js';
import { callApi } from '../testing/folder-access.js';
import { TestPluginsFolder } from '../testing/plugins-folder.js';
import { startUploadHarness } from '../testing/upload-harness.js';

// What a plugin adds to PaperStack, as its page in Settings → Plugins lists it (ADR 0101): each
// entry of its manifest's `ui` block, where it sits, and the lowest role that sees it, worked out
// from its call's action, whether the plugin is installed, on or off.

type Harness = Awaited<ReturnType<typeof startUploadHarness>>;

/** What the plugin page of `name` says it adds. */
async function addsOf(harness: Harness, name: string): Promise<unknown> {
  const answer = await callApi(harness.url, harness.cookie, 'GET', `/api/v1/plugins/${name}`);
  expect(answer.status).toBe(200);
  return (JSON.parse(answer.text) as { adds: unknown }).adds;
}

/** The UI file the manifests below name, which must exist for the plugin to be read. */
const uiFiles = { 'dist/ui.js': 'export const sections = {};\n' };

describe('what a plugin adds to PaperStack', () => {
  const folder = TestPluginsFolder.make();
  let harness: Harness;

  beforeAll(async () => {
    await addGreeter(
      folder,
      'greeter',
      {
        ui: {
          file: 'dist/ui.js',
          toolbar: [{ key: 'say-hi', label: 'Say hi', icon: 'hand', call: 'greet' }],
          actions: [
            { key: 'stamp', label: 'Stamp it', icon: 'stamp', call: 'stamp' },
            { key: 'inspect', label: 'Inspect it', icon: 'search', call: 'inspect' },
          ],
          sections: [{ key: 'greeting', title: 'Greeting', call: 'greet' }],
        },
      },
      uiFiles,
    );
    await addGreeter(folder, 'quiet');
    await addExtensionPointsCheck(folder);
    await addGreeter(
      folder,
      'plain-section',
      {
        ui: { file: 'dist/ui.js', sections: [{ key: 'notes', title: 'Notes' }] },
      },
      uiFiles,
    );
    harness = await startUploadHarness({ env: { PLUGINS_PATH: folder.path } });
  });

  afterAll(async () => {
    await harness.stop();
  });

  it('lists each entry with where it sits and the lowest role its call lets through', async () => {
    expect(await addsOf(harness, 'greeter')).toEqual([
      {
        point: 'document.toolbar',
        key: 'say-hi',
        label: 'Say hi',
        seenFrom: 'viewer',
        level: 'view',
      },
      {
        point: 'document.actions',
        key: 'stamp',
        label: 'Stamp it',
        seenFrom: 'member',
        level: 'edit',
      },
      {
        point: 'document.actions',
        key: 'inspect',
        label: 'Inspect it',
        seenFrom: 'admin',
        level: 'edit',
      },
      {
        point: 'document.sections',
        key: 'greeting',
        label: 'Greeting',
        seenFrom: 'viewer',
        level: 'view',
      },
    ]);
  });

  it('lists the entries at the ADR 0107 points, with the level each needs on the document, and the settings section for admins with none', async () => {
    expect(await addsOf(harness, extensionPointsCheck)).toEqual([
      {
        point: 'document.tabs',
        key: 'history',
        label: 'Check history',
        seenFrom: 'viewer',
        level: 'view',
      },
      {
        point: 'document.facts',
        key: 'checked',
        label: 'Checked',
        seenFrom: 'viewer',
        level: 'view',
      },
      {
        point: 'document.facts',
        key: 'marked',
        label: 'Marked',
        seenFrom: 'viewer',
        level: 'view',
      },
      {
        point: 'document.facts',
        key: 'noted',
        label: 'Noted',
        seenFrom: 'viewer',
        level: 'view',
      },
      {
        point: 'document.list.actions',
        key: 'mark-many',
        label: 'Mark',
        seenFrom: 'member',
        level: 'edit',
      },
      {
        point: 'document.list.actions',
        key: 'count-many',
        label: 'Count',
        seenFrom: 'viewer',
        level: 'download',
      },
      {
        point: 'document.row-menu',
        key: 'peek-row',
        label: 'Peek',
        seenFrom: 'viewer',
        level: 'view',
      },
      {
        point: 'document.row-menu',
        key: 'mark-row',
        label: 'Mark',
        seenFrom: 'member',
        level: 'edit',
      },
      {
        point: 'document.row-menu',
        key: 'inspect-row',
        label: 'Inspect',
        seenFrom: 'admin',
        level: 'edit',
      },
      {
        point: 'settings.sections',
        key: 'rules',
        label: 'Extension points check',
        seenFrom: 'admin',
        level: null,
      },
    ]);
  });

  it('lets everyone see a section with no call', async () => {
    expect(await addsOf(harness, 'plain-section')).toEqual([
      {
        point: 'document.sections',
        key: 'notes',
        label: 'Notes',
        seenFrom: 'viewer',
        level: 'view',
      },
    ]);
  });

  it('lists nothing for a plugin without a ui block', async () => {
    expect(await addsOf(harness, 'quiet')).toEqual([]);
  });
});
