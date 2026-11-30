import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { SmokePluginsFolder } from './smoke-plugins.ts';

describe('the smoke stack’s plugins folder', () => {
  let folder: SmokePluginsFolder | undefined;
  afterEach(() => {
    if (folder) rmSync(folder.path, { recursive: true, force: true });
  });

  const manifestOf = (plugin: string) =>
    readFileSync(join(folder?.path ?? '', plugin, 'manifest.json'), 'utf8');

  it('holds the built Hello, Auto-tag, File PDFs into a folder and Word count, the test-only Settings check and Needs Hello, Too New (needing PaperStack >=99) and Broken (an unreadable manifest)', async () => {
    folder = await SmokePluginsFolder.make();

    expect(JSON.parse(manifestOf('hello'))).toMatchObject({ name: 'hello', version: '1.0.0' });
    expect(readFileSync(join(folder.path, 'hello', 'dist', 'index.js'), 'utf8')).toContain(
      'onInstall',
    );
    expect(JSON.parse(manifestOf('auto-tag'))).toMatchObject({
      name: 'auto-tag',
      displayName: 'Auto-tag by file type',
    });
    expect(readFileSync(join(folder.path, 'auto-tag', 'dist', 'index.js'), 'utf8')).toContain(
      'document.created',
    );
    expect(JSON.parse(manifestOf('pdf-folder'))).toMatchObject({
      name: 'pdf-folder',
      displayName: 'File PDFs into a folder',
      requires: { 'auto-tag': '>=1.0.0' },
    });
    expect(readFileSync(join(folder.path, 'pdf-folder', 'dist', 'index.js'), 'utf8')).toContain(
      'document.tagged',
    );
    expect(JSON.parse(manifestOf('word-count'))).toMatchObject({
      name: 'word-count',
      displayName: 'Word count',
      scopes: ['documents:read'],
    });
    expect(statSync(join(folder.path, 'word-count', 'dist', 'ui.js')).size).toBeGreaterThan(0);
    expect(JSON.parse(manifestOf('needs-hello'))).toMatchObject({
      name: 'needs-hello',
      displayName: 'Needs Hello',
      requires: { hello: '>=1.0.0' },
    });
    expect(JSON.parse(manifestOf('settings-check'))).toMatchObject({
      name: 'settings-check',
      displayName: 'Settings check',
      scopes: [],
      events: [],
      settings: expect.arrayContaining([
        { key: 'apiKey', type: 'secret', label: 'API key', required: true },
        { key: 'signature', type: 'text', label: 'Signature', required: true, multiline: true },
      ]) as unknown,
    });
    expect(readFileSync(join(folder.path, 'settings-check', 'index.js'), 'utf8')).toContain(
      "onEnable: (ctx) => report('onEnable', ctx)",
    );
    expect(JSON.parse(manifestOf('too-new'))).toMatchObject({
      name: 'too-new',
      displayName: 'Too New',
      paperstack: '>=99',
    });
    expect(() => {
      JSON.parse(manifestOf('broken'));
    }).toThrow();
  });

  it('holds the test-only UI check, a plugin that is not official with a UI file, and Big UI, whose UI file is over 2 MB', async () => {
    folder = await SmokePluginsFolder.make();

    expect(JSON.parse(manifestOf('ui-check'))).toMatchObject({
      name: 'ui-check',
      displayName: 'UI check',
      calls: [{ key: 'look', kind: 'read' }],
      ui: {
        file: 'dist/ui.js',
        toolbar: [{ label: 'Look closer', call: 'look' }],
        sections: [{ title: 'UI check notes', call: 'look' }],
      },
    });
    expect(readFileSync(join(folder.path, 'ui-check', 'dist', 'ui.js'), 'utf8')).toContain(
      'sections',
    );
    expect(JSON.parse(manifestOf('big-ui'))).toMatchObject({
      name: 'big-ui',
      displayName: 'Big UI',
      ui: { file: 'dist/ui.js' },
    });
    expect(statSync(join(folder.path, 'big-ui', 'dist', 'ui.js')).size).toBe(2 * 1024 * 1024 + 1);
  });

  it('holds the test-only Escape check and Busy loop, plugins that are not official whose sections (and Escape check’s tab and settings section) show in sandboxed frames', async () => {
    folder = await SmokePluginsFolder.make();

    expect(JSON.parse(manifestOf('escape-check'))).toMatchObject({
      name: 'escape-check',
      displayName: 'Escape check',
      scopes: [],
      ui: {
        file: 'dist/ui.js',
        sections: [{ key: 'attempts', title: 'Escape check' }],
        tabs: [{ key: 'tab-attempts', title: 'Escape tab' }],
        settingsSections: [{ key: 'settings-attempts', title: 'Escape check settings' }],
      },
    });
    const escapeUI = readFileSync(join(folder.path, 'escape-check', 'dist', 'ui.js'), 'utf8');
    for (const attempt of [
      'parent.document',
      'document.cookie',
      'top.location',
      'popup',
      'a document in its props',
      'a document call',
      'saving plugin settings',
    ]) {
      expect(escapeUI).toContain(`'${attempt}'`);
    }
    expect(escapeUI).toContain('sections: { attempts: ');
    expect(escapeUI).toContain("'settings-attempts': (props) => h(Attempts");
    expect(escapeUI).toContain("tabs: { 'tab-attempts': (props) => h(Attempts");
    expect(JSON.parse(manifestOf('busy-loop'))).toMatchObject({
      name: 'busy-loop',
      displayName: 'Busy loop',
      ui: { file: 'dist/ui.js', sections: [{ key: 'loop', title: 'Busy loop' }] },
    });
    expect(readFileSync(join(folder.path, 'busy-loop', 'dist', 'ui.js'), 'utf8')).toContain(
      'Date.now() + 6000',
    );
  });

  it('holds Auto-tag copy, the built Auto-tag renamed, so not official, its UI file the same', async () => {
    folder = await SmokePluginsFolder.make();

    const built = JSON.parse(
      readFileSync(new URL('../plugins/auto-tag/manifest.json', import.meta.url), 'utf8'),
    ) as Record<string, unknown>;
    expect(JSON.parse(manifestOf('auto-tag-copy'))).toEqual({
      ...built,
      name: 'auto-tag-copy',
      displayName: 'Auto-tag copy',
    });
    expect(readFileSync(join(folder.path, 'auto-tag-copy', 'dist', 'ui.js'))).toEqual(
      readFileSync(new URL('../plugins/auto-tag/dist/ui.js', import.meta.url)),
    );
  });

  it('never puts a test-only plugin in the repo’s plugins folder', () => {
    const examples = readdirSync(fileURLToPath(new URL('../plugins', import.meta.url)));

    for (const testOnly of ['escape-check', 'busy-loop', 'ui-check', 'settings-check']) {
      expect(examples).not.toContain(testOnly);
    }
  });

  it('is readable by the containers’ own user, though made under a private temp folder', async () => {
    folder = await SmokePluginsFolder.make();

    expect(statSync(folder.path).mode & 0o777).toBe(0o755);
  });

  it('takes more plugins, and swaps a folder for another, as before a restart', async () => {
    folder = await SmokePluginsFolder.make();

    await folder.add('spy', { manifest: { name: 'spy', version: '1.0.0' } });
    await folder.add('too-new', { manifest: { name: 'too-new', version: '2.0.0' } });

    expect(JSON.parse(manifestOf('spy'))).toMatchObject({ name: 'spy' });
    expect(JSON.parse(manifestOf('too-new'))).toEqual({ name: 'too-new', version: '2.0.0' });
    expect(readFileSync(join(folder.path, 'too-new', 'index.js'), 'utf8')).toBe(
      'export default {};\n',
    );
  });

  it('writes a plugin’s other files by their path in its folder', async () => {
    folder = await SmokePluginsFolder.empty();

    await folder.add('spy', {
      manifest: { name: 'spy', version: '1.0.0' },
      files: { 'dist/ui.js': 'export default {};\n' },
    });

    expect(readFileSync(join(folder.path, 'spy', 'dist', 'ui.js'), 'utf8')).toBe(
      'export default {};\n',
    );
  });
});
