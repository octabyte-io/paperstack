import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { access, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeOlderAutoTag } from '@paperstack/config/older-plugin';
import { inject } from 'vitest';
import { claimPluginName } from './plugin-names.js';

/**
 * A plugin in the repo's plugins folder copied in as it is built, by folder (Turborepo builds it
 * before the api tests): an example, or the official OCR or AI.
 */
type Example = 'hello' | 'auto-tag' | 'ocr' | 'ai';

/** Where the built OCR looks for the programs it runs, as its code says. */
const ocrProgramFolders =
  "const programFolders = ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'];";

/** The ready-to-run part of an example: its built code, and its plugin migrations when it keeps data. */
const readyToRun = ['manifest.json', 'package.json', 'dist', 'migrations'];

const exampleFolder = (example: Example) =>
  fileURLToPath(new URL(`../../../../plugins/${example}`, import.meta.url));

/** The frozen built Hello's plugin name, which is also its folder's name. */
export const frozenHello = 'frozen-hello';

/** The frozen built Hello: a built plugin folder committed once and never rebuilt in 1.x. */
const frozenHelloFolder = fileURLToPath(
  new URL(`../../../../plugins/hello/frozen/build/${frozenHello}`, import.meta.url),
);

/**
 * A manifest for a test plugin named `name`: version 1.0.0, fitting any PaperStack, asking for no
 * scopes and hearing no events. `fields` replaces or adds fields; an `undefined` field is left out.
 */
export function testManifest(
  name: string,
  fields: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    name,
    version: '1.0.0',
    displayName: name.charAt(0).toUpperCase() + name.slice(1),
    paperstack: '*',
    scopes: [],
    events: [],
    ...fields,
  };
}

/** One test plugin's files: what a plugin author would drop into the plugins folder. */
export interface TestPlugin {
  /** The manifest, written as JSON; text is written as it is (say, JSON that can’t be parsed); `null` leaves it out. */
  manifest: Record<string, unknown> | string | null;
  /** The plain JavaScript of the plugin's `main` (`index.js`): a plugin with no hooks by default. */
  code?: string;
  /** The `package.json`, written as JSON; `null` leaves it out. By default its `main` is `index.js`. */
  packageJson?: Record<string, unknown> | null;
  /** More files, by their path inside the plugin's folder (such as `migrations/0000_notes.sql`). */
  files?: Record<string, string | Uint8Array>;
}

const noHooks = 'export default {};\n';

/**
 * A throwaway plugins folder for one test's api and worker, as the `PLUGINS_PATH` setting: tests
 * add the plugins they need (several at once), and may swap or remove a folder before a restart.
 * Made empty under the run's temp folder.
 */
export class TestPluginsFolder {
  private constructor(readonly path: string) {}

  /** A new, empty plugins folder. */
  static make(): TestPluginsFolder {
    const path = testPluginsPath();
    mkdirSync(path, { recursive: true });
    return new TestPluginsFolder(path);
  }

  /** Writes `plugin` into subfolder `folder`, replacing whatever was there. */
  async add(folder: string, plugin: TestPlugin): Promise<void> {
    const target = join(this.path, folder);
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { recursive: true });
    const { manifest, packageJson = { type: 'module', main: 'index.js' } } = plugin;
    if (manifest !== null) {
      const text = typeof manifest === 'string' ? manifest : JSON.stringify(manifest, null, 2);
      await writeFile(join(target, 'manifest.json'), text);
    }
    if (packageJson !== null) {
      await writeFile(join(target, 'package.json'), JSON.stringify(packageJson, null, 2));
    }
    await writeFile(join(target, 'index.js'), plugin.code ?? noHooks);
    for (const [file, text] of Object.entries(plugin.files ?? {})) {
      await mkdir(dirname(join(target, file)), { recursive: true });
      await writeFile(join(target, file), text);
    }
  }

  /** Copies the built Hello example in as subfolder `folder`, as an admin would. */
  async addHello(folder = 'hello'): Promise<void> {
    await this.addExample('hello', folder);
  }

  /**
   * Copies the frozen built Hello (`plugins/hello/frozen/build/frozen-hello`) in exactly as
   * committed, as an admin would drop it in, as subfolder `frozen-hello`. It keeps data, so its name
   * is claimed for this test file (`claimPluginName`).
   */
  async addFrozenHello(): Promise<void> {
    await claimPluginName(frozenHello);
    const target = join(this.path, frozenHello);
    await rm(target, { recursive: true, force: true });
    await cp(frozenHelloFolder, target, { recursive: true });
  }

  /**
   * Copies the built "Auto-tag by file type" example in, as an admin would, as plugin `name` (its
   * subfolder too). It keeps data, so `name` must be one no other test file uses
   * (`claimPluginName`): each other test file gives its copy a name of its own. A file that only
   * lists it, never installing it, sets up no data and claims nothing (`neverInstalled`).
   */
  async addAutoTag(name = 'auto-tag', { neverInstalled = false } = {}): Promise<void> {
    if (!neverInstalled) await claimPluginName(name);
    await this.addExample('auto-tag', name);
    await this.rename(name);
  }

  /**
   * Writes in, as plugin `name` (as `addAutoTag`), the Auto-tag before its newest plugin migration,
   * made from the built example (see `writeOlderAutoTag`).
   */
  async addOlderAutoTag(name = 'auto-tag'): Promise<void> {
    await claimPluginName(name);
    await writeOlderAutoTag(exampleFolder('auto-tag'), join(this.path, name));
    await this.rename(name);
  }

  /**
   * Copies the built official AI in as plugin `name`, as an admin would. It keeps data, so `name` is
   * claimed for this test file (`claimPluginName`): a file other than the one running the built-in
   * AI gives its copy a name of its own.
   */
  async addAi(name: string): Promise<void> {
    await claimPluginName(name);
    await this.addExample('ai', name);
    await this.rename(name);
  }

  /**
   * Copies the built official OCR in as plugin `name` (its subfolder too), as an admin would. It
   * keeps no data, so any name will do. `withoutPrograms` makes it a copy on a server where
   * `tesseract` and `vipsthumbnail` aren't installed: its built code looks for them in a folder that
   * doesn't exist (OCR itself has no switch for this).
   */
  async addOcr(name = 'ocr', { withoutPrograms = false } = {}): Promise<void> {
    await this.addExample('ocr', name);
    await this.rename(name);
    if (!withoutPrograms) return;
    const programsFile = join(this.path, name, 'dist', 'programs.js');
    const code = await readFile(programsFile, 'utf8');
    if (!code.includes(ocrProgramFolders))
      throw new Error(`The built OCR no longer says where its programs are: ${programsFile}`);
    const nowhere = join(this.path, name, 'no-programs-here');
    await writeFile(
      programsFile,
      code.replace(ocrProgramFolders, `const programFolders = [${JSON.stringify(nowhere)}];`),
    );
  }

  /** Names the plugin in subfolder `name` so in its manifest, unless it is named so already. */
  private async rename(name: string): Promise<void> {
    const manifestFile = join(this.path, name, 'manifest.json');
    const manifest = JSON.parse(await readFile(manifestFile, 'utf8')) as Record<string, unknown>;
    if (manifest.name === name) return;
    await writeFile(manifestFile, JSON.stringify({ ...manifest, name }, null, 2));
  }

  /** Copies the ready-to-run part of example `example` in as subfolder `folder`. */
  private async addExample(example: Example, folder: string): Promise<void> {
    const target = join(this.path, folder);
    await rm(target, { recursive: true, force: true });
    for (const file of readyToRun) {
      const from = join(exampleFolder(example), file);
      if (existsSync(from)) await cp(from, join(target, file), { recursive: true });
    }
  }

  /** Removes subfolder `folder`. */
  async remove(folder: string): Promise<void> {
    await rm(join(this.path, folder), { recursive: true, force: true });
  }

  /** Whether `file` (a path inside the plugins folder) exists. */
  async has(file: string): Promise<boolean> {
    return access(join(this.path, file)).then(
      () => true,
      () => false,
    );
  }
}

/** A fresh path for a plugins folder under the run's temp folder (not made yet). */
function testPluginsPath(): string {
  return join(inject('storageFolders'), `plugins-${randomUUID()}`);
}
