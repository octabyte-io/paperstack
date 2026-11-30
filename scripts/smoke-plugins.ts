// Plugins in `pnpm smoke` (scripts/smoke.ts). The smoke stack mounts a throwaway plugins folder of
// its own (PLUGINS_FOLDER), holding the built Hello, Auto-tag by file type, File PDFs into a folder
// and Word count examples, "Auto-tag copy" (the built Auto-tag renamed, so not official), the test-only "Settings check" (one setting of every kind, logging its
// settings each time it runs), "Needs Hello" (requires Hello >=1.0.0, for the browser tests), "UI
// check" (not official, with a toolbar button, a section and a UI file), "Escape check" and "Busy
// loop" (sections that try to escape their sandboxed frame or keep it busy, see
// scripts/smoke-frame-plugins.ts), "Big UI" (a UI file over 2 MB), "Too New" (needs PaperStack >=99) and "Broken" (an unreadable manifest); more plugins can be
// added and a folder swapped for another before a restart. Through the web port, the list shows
// OCR (built into the api image), Hello, Auto-tag, Auto-tag copy, File PDFs into a folder, Word count, Settings check, Needs Hello,
// UI check, Escape check and Busy loop available, Too New not fitting and Big UI and Broken unreadable; the owner installs Hello and
// turns it on through the api; after the api and the worker restart Hello is still on and its
// process runs in the worker; then it is turned off (its process stops) and uninstalled.
import { writeOlderAutoTag } from '@paperstack/config/older-plugin';
import { existsSync } from 'node:fs';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  secretKeysOf,
  settingsCheckSettings,
  settingsReportCode,
} from '@paperstack/config/settings-check-plugin';
import { expectEqual, get, post, remove, step } from './smoke-http.ts';
import { composeOutput, envSettings } from './smoke-compose.ts';
import { busyLoop, escapeCheck } from './smoke-frame-plugins.ts';

/** The example plugins in the repo's `plugins/` folder, by folder name. */
type Example = 'hello' | 'auto-tag' | 'pdf-folder' | 'word-count';

/** The built example plugin `example` (`pnpm smoke` has Turborepo build each first). */
const exampleFolder = (example: Example) =>
  fileURLToPath(new URL(`../plugins/${example}`, import.meta.url));

/** One plugin's files as an admin drops them in: the manifest (JSON, or text as it is) and its code. */
export interface SmokePlugin {
  manifest: Record<string, unknown> | string;
  /** The plain JavaScript of `index.js`, the `main` of its package.json: no hooks by default. */
  code?: string;
  /** Its other files, by their path in its folder (such as the UI file its `ui` block names). */
  files?: Record<string, string>;
}

/**
 * The test-only "UI check": not on PaperStack's list of official plugins, so its "Look closer"
 * toolbar button shows on a document (PaperStack draws it) and its "UI check notes" section, which
 * draws nothing, shows in a sandboxed frame; its `look` call answers.
 */
const uiCheck: SmokePlugin = {
  manifest: {
    name: 'ui-check',
    version: '1.0.0',
    displayName: 'UI check',
    paperstack: '*',
    scopes: [],
    events: [],
    calls: [{ key: 'look', label: 'Look closer', kind: 'read' }],
    ui: {
      file: 'dist/ui.js',
      toolbar: [{ key: 'look', label: 'Look closer', icon: 'search', call: 'look' }],
      sections: [{ key: 'notes', title: 'UI check notes', call: 'look' }],
    },
  },
  code: "export default { calls: { look: async () => ({ message: 'Looked closer' }) } };\n",
  files: {
    'dist/ui.js': [
      "const { defineUI } = globalThis.__paperstackPluginUI['@octabyte-io/paperstack-plugin-sdk/ui'];",
      'export default defineUI({ sections: { notes: () => null } });',
      '',
    ].join('\n'),
  },
};

/** The test-only "Big UI": its UI file is one byte over the 2 MB a UI file may be. */
const bigUI: SmokePlugin = {
  manifest: {
    name: 'big-ui',
    version: '1.0.0',
    displayName: 'Big UI',
    paperstack: '*',
    scopes: [],
    events: [],
    calls: [{ key: 'look', label: 'Look', kind: 'read' }],
    ui: { file: 'dist/ui.js', sections: [{ key: 'notes', title: 'Notes', call: 'look' }] },
  },
  files: { 'dist/ui.js': `// ${'x'.repeat(2 * 1024 * 1024 + 1 - 4)}\n` },
};

/**
 * The smoke stack's plugins folder, a fresh one under the system's temp folder, readable by the
 * containers' own user (it is mounted read-only into the api and the worker).
 */
export class SmokePluginsFolder {
  readonly path: string;

  private constructor(path: string) {
    this.path = path;
  }

  /**
   * A new folder holding Hello, the older Auto-tag (see scripts/smoke-plugin-data.ts), Auto-tag
   * copy (see `addAutoTagCopy`), File PDFs into a folder, Word count, Settings check, Needs Hello, UI check, Escape check, Busy loop, Big
   * UI, Too New and Broken.
   */
  static async make(): Promise<SmokePluginsFolder> {
    const folder = await SmokePluginsFolder.empty();
    await folder.addHello();
    await folder.addOlderAutoTag();
    await folder.addAutoTagCopy();
    await folder.addExample('pdf-folder', 'pdf-folder');
    await folder.addExample('word-count', 'word-count');
    await folder.addSettingsCheck();
    await folder.add('needs-hello', {
      manifest: {
        name: 'needs-hello',
        version: '1.0.0',
        displayName: 'Needs Hello',
        paperstack: '*',
        requires: { hello: '>=1.0.0' },
        scopes: [],
        events: [],
      },
    });
    await folder.add('ui-check', uiCheck);
    await folder.add('big-ui', bigUI);
    await folder.add('escape-check', escapeCheck);
    await folder.add('busy-loop', busyLoop);
    await folder.add('too-new', {
      manifest: {
        name: 'too-new',
        version: '1.0.0',
        displayName: 'Too New',
        paperstack: '>=99',
        scopes: [],
        events: [],
      },
    });
    await folder.add('broken', { manifest: '{ "name": "broken", ' });
    return folder;
  }

  /** A new, empty folder, for a stack that needs other plugins than the smoke stack's. */
  static async empty(): Promise<SmokePluginsFolder> {
    const path = await mkdtemp(join(tmpdir(), 'paperstack-smoke-plugins-'));
    await chmod(path, 0o755);
    return new SmokePluginsFolder(path);
  }

  /** Writes `plugin` into subfolder `folder`, replacing whatever was there (a swap before a restart). */
  async add(
    folder: string,
    { manifest, code = 'export default {};\n', files = {} }: SmokePlugin,
  ): Promise<void> {
    const target = await this.emptied(folder);
    const text = typeof manifest === 'string' ? manifest : JSON.stringify(manifest, null, 2);
    await writeFile(join(target, 'manifest.json'), text);
    const packageJson = { type: 'module', main: 'index.js' };
    await writeFile(join(target, 'package.json'), JSON.stringify(packageJson, null, 2));
    await writeFile(join(target, 'index.js'), code);
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(target, path)), { recursive: true, mode: 0o755 });
      await writeFile(join(target, path), content);
    }
  }

  /** Copies the built Hello in as subfolder `folder`, as an admin would. */
  addHello(folder = 'hello'): Promise<void> {
    return this.addExample('hello', folder);
  }

  /** Copies the ready-to-run part of the built example `example` in as subfolder `folder`. */
  async addExample(example: Example, folder: string): Promise<void> {
    const target = await this.emptied(folder);
    // Its built code, and its plugin migrations when it keeps data.
    for (const file of ['manifest.json', 'package.json', 'dist', 'migrations']) {
      const from = join(exampleFolder(example), file);
      if (existsSync(from)) await cp(from, join(target, file), { recursive: true });
    }
  }

  /** Writes in, as subfolder `folder`, Auto-tag before its newest plugin migration (made from the built one). */
  addOlderAutoTag(folder = 'auto-tag'): Promise<void> {
    return writeOlderAutoTag(exampleFolder('auto-tag'), join(this.path, folder));
  }

  /**
   * Copies the built Auto-tag in as subfolder `auto-tag-copy`, named `auto-tag-copy` and shown as
   * "Auto-tag copy": its name isn't on PaperStack's list, so it isn't official and its tab and
   * settings section draw in sandboxed frames, from the very UI file the official one draws natively.
   */
  async addAutoTagCopy(): Promise<void> {
    await this.addExample('auto-tag', 'auto-tag-copy');
    const manifestFile = join(this.path, 'auto-tag-copy', 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestFile, 'utf8')) as Record<string, unknown>;
    const renamed = { ...manifest, name: 'auto-tag-copy', displayName: 'Auto-tag copy' };
    await writeFile(manifestFile, JSON.stringify(renamed, null, 2));
  }

  /**
   * Writes the test-only "Settings check" plugin in as subfolder `settings-check`: the settings list
   * the api's tests use, no scopes and no events, and code that logs its settings on each hook (one
   * line under `plugin:settings-check`: "Settings " then JSON with each secret's SHA-256 only).
   * `extra` settings are added after that list.
   */
  addSettingsCheck(extra: readonly Record<string, unknown>[] = []): Promise<void> {
    return this.add('settings-check', {
      manifest: {
        name: 'settings-check',
        version: '1.0.0',
        displayName: 'Settings check',
        paperstack: '*',
        scopes: [],
        events: [],
        settings: [...settingsCheckSettings, ...extra],
      },
      code: settingsReportCode(secretKeysOf(settingsCheckSettings), [], []),
    });
  }

  /** Removes the whole folder. */
  async removeAll(): Promise<void> {
    await rm(this.path, { recursive: true, force: true });
  }

  private async emptied(folder: string): Promise<string> {
    const target = join(this.path, folder);
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { mode: 0o755 });
    return target;
  }
}

interface ListedPlugin {
  name: string;
  state: string;
  installed: { enabled: boolean; approvedScopes: string[] } | null;
}

/** Hello as `GET /api/v1/plugins/hello` answers it. */
async function hello(cookie: string): Promise<ListedPlugin> {
  const answer = await get('/api/v1/plugins/hello', cookie);
  expectEqual(answer.status, 200, 'GET /api/v1/plugins/hello status');
  return JSON.parse(answer.body) as ListedPlugin;
}

/** Whether `count` Hello processes run in the worker container, as its `ps` lists them. */
async function helloProcesses(count: number): Promise<void> {
  const listed = await composeOutput('exec', '-T', 'worker', 'ps', '-o', 'args');
  const processes = listed
    .split('\n')
    .filter((args) => args.includes('plugin-runner') && args.includes('/plugins/hello/'));
  expectEqual(processes.length, count, 'Hello processes in the worker');
}

/**
 * A fresh smoke plugins folder (see `SmokePluginsFolder.make`), which the smoke stack mounts as its
 * plugins folder from then on.
 */
export async function mountedPluginsFolder(): Promise<SmokePluginsFolder> {
  const folder = await SmokePluginsFolder.make();
  envSettings['PLUGINS_FOLDER'] = folder.path;
  return folder;
}

/** The smoke stack's OCR languages folder, made empty as the run starts. */
export interface SmokeOcrLanguagesFolder {
  readonly path: string;
  readonly remove: () => Promise<void>;
}

/**
 * A fresh, empty OCR languages folder, which the smoke stack mounts (OCR_LANGUAGES_FOLDER) from then
 * on; readable by the worker's user, as a self-hoster's would be.
 */
export async function mountedOcrLanguagesFolder(): Promise<SmokeOcrLanguagesFolder> {
  const path = await mkdtemp(join(tmpdir(), 'paperstack-smoke-ocr-languages-'));
  await chmod(path, 0o755);
  envSettings['OCR_LANGUAGES_FOLDER'] = path;
  return { path, remove: () => rm(path, { recursive: true, force: true }) };
}

/**
 * The list shows the built-in AI and OCR, Hello, Auto-tag, Auto-tag copy, File PDFs into a folder, Word count, Settings check, Needs Hello,
 * UI check, Escape check and Busy loop available, Too New not fitting and Big UI and Broken unreadable; then the owner
 * (`cookie`) installs Hello and turns it on, approving its scope, and its process runs in the worker.
 */
export async function helloIsTurnedOn(cookie: string): Promise<void> {
  await step(
    'GET /api/v1/plugins lists AI, OCR, Hello, Auto-tag, Auto-tag copy, File PDFs into a folder, Word count, Settings check, Needs Hello, UI check, Escape check and Busy loop available, Too New not fitting, Big UI and Broken unreadable',
    async () => {
      const answer = await get('/api/v1/plugins', cookie);
      expectEqual(answer.status, 200, 'GET /api/v1/plugins status');
      const list = JSON.parse(answer.body) as {
        plugins: ListedPlugin[];
        unreadable: { folder: string }[];
      };
      expectEqual(
        Object.fromEntries(list.plugins.map(({ name, state }) => [name, state])),
        {
          ai: 'available',
          ocr: 'available',
          hello: 'available',
          'auto-tag': 'available',
          'auto-tag-copy': 'available',
          'pdf-folder': 'available',
          'word-count': 'available',
          'settings-check': 'available',
          'needs-hello': 'available',
          'ui-check': 'available',
          'escape-check': 'available',
          'busy-loop': 'available',
          'too-new': 'doesnt_fit',
        },
        'plugin states',
      );
      expectEqual(
        list.unreadable.map(({ folder }) => folder),
        ['big-ui', 'broken'],
        'unreadable folders',
      );
    },
  );
  // Each sent once: trying again would be refused as done already.
  await step(
    'POST /api/v1/plugins/hello/install installs Hello, still off',
    async () => {
      const installed = await post('/api/v1/plugins/hello/install', {}, cookie);
      expectEqual(installed.status, 200, 'POST /api/v1/plugins/hello/install status');
      expectEqual((JSON.parse(installed.body) as ListedPlugin).state, 'installed', 'state');
    },
    0,
  );
  await step(
    'POST /api/v1/plugins/hello/enable turns Hello on, approving documents:read',
    async () => {
      const enabled = await post(
        '/api/v1/plugins/hello/enable',
        { approvedScopes: ['documents:read'] },
        cookie,
      );
      expectEqual(enabled.status, 200, 'POST /api/v1/plugins/hello/enable status');
      expectEqual((JSON.parse(enabled.body) as ListedPlugin).state, 'enabled', 'state');
    },
    0,
  );
  await step("Hello's process runs in the worker", () => helloProcesses(1));
}

/**
 * After the api and the worker restart, Hello is still on with its approval and its process runs
 * in the worker again; then the owner turns it off (its process stops) and uninstalls it.
 */
export async function helloOutlivesRestartUntilUninstalled(cookie: string): Promise<void> {
  await step('Hello is still on, with documents:read approved, after the restart', async () => {
    const { state, installed } = await hello(cookie);
    expectEqual(
      { state, enabled: installed?.enabled, approvedScopes: installed?.approvedScopes },
      { state: 'enabled', enabled: true, approvedScopes: ['documents:read'] },
      'Hello',
    );
  });
  await step(
    "Hello's process runs in the worker again after the restart",
    () => helloProcesses(1),
    60,
  );
  await step(
    'POST /api/v1/plugins/hello/disable turns Hello off with no warning',
    async () => {
      const disabled = await post('/api/v1/plugins/hello/disable', {}, cookie);
      expectEqual(disabled.status, 200, 'POST /api/v1/plugins/hello/disable status');
      const { plugin, warning } = JSON.parse(disabled.body) as {
        plugin: ListedPlugin;
        warning: string | null;
      };
      expectEqual({ state: plugin.state, warning }, { state: 'installed', warning: null }, 'off');
    },
    0,
  );
  await step("Hello's process has stopped in the worker", () => helloProcesses(0));
  await step(
    'DELETE /api/v1/plugins/hello uninstalls Hello, available again',
    async () => {
      const uninstalled = await remove('/api/v1/plugins/hello', cookie);
      expectEqual(uninstalled.status, 204, 'DELETE /api/v1/plugins/hello status');
      const { state, installed } = await hello(cookie);
      expectEqual({ state, installed }, { state: 'available', installed: null }, 'Hello');
    },
    0,
  );
}
