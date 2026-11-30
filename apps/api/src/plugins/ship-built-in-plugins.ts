// The official plugins built into the api image (ADR 0118), shipped by the build: each is checked
// to be versioned with PaperStack (its `version` and its `paperstack` range both exactly
// PaperStack's version), and the image build copies their ready-to-run part into the built-in
// plugins place. The example plugins (Hello, Auto-tag by file type, File PDFs into a folder, Word
// count) are not on this list: they stay in the repo, never in the image.
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

/**
 * The file listing the plugins built into the api image, by folder (which is also the plugin's
 * name): the one list of them, which `pnpm release` reads too, to bump the same folders
 * (scripts/bump-version.ts). Read only by the build, so the image never carries it.
 */
const builtInPluginsFile = new URL('../../built-in-plugins.json', import.meta.url);

/** The names of the plugins built into the api image, as listed in {@link builtInPluginsFile}. */
export const builtInPluginNames = async (): Promise<string[]> =>
  z.array(z.string()).parse(JSON.parse(await readFile(builtInPluginsFile, 'utf8')));

/** The ready-to-run part of a plugin: its built code, and its plugin migrations when it keeps data. */
const readyToRun = ['manifest.json', 'package.json', 'dist', 'migrations'];

const versionFields = z.object({ version: z.unknown(), paperstack: z.unknown() });

/** Throws, saying what to change, unless the plugin `name` in `folder` is versioned with PaperStack. */
async function checkVersioned(name: string, folder: string, version: string): Promise<void> {
  const manifestFile = join(folder, 'manifest.json');
  let manifest: z.infer<typeof versionFields>;
  try {
    manifest = versionFields.parse(JSON.parse(await readFile(manifestFile, 'utf8')));
  } catch (error) {
    throw new Error(
      `The built-in plugin ${name} can’t be read from ${manifestFile}: ${(error as Error).message}`,
      { cause: error },
    );
  }
  for (const field of ['version', 'paperstack'] as const) {
    if (manifest[field] !== version) {
      throw new Error(
        `The built-in plugin ${name} must be versioned with PaperStack ${version}: its manifest.json has "${field}": ${JSON.stringify(manifest[field])}; set it to "${version}"`,
      );
    }
  }
}

/**
 * Checks every built-in plugin in the plugins folder `pluginsPath` is versioned with PaperStack
 * `version`, throwing at the first that isn't; given a `place`, then copies each one's
 * ready-to-run part into it, as a subfolder of its name.
 */
export async function shipBuiltInPlugins(
  pluginsPath: string,
  version: string,
  place?: string,
): Promise<void> {
  const names = await builtInPluginNames();
  for (const name of names) {
    await checkVersioned(name, join(pluginsPath, name), version);
  }
  if (place === undefined) return;
  for (const name of names) {
    const target = join(place, name);
    await mkdir(target, { recursive: true });
    for (const file of readyToRun) {
      const from = join(pluginsPath, name, file);
      if (existsSync(from)) await cp(from, join(target, file), { recursive: true });
    }
  }
}
