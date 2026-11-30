// Shipping the official plugins built into the api image (ADR 0118): the build checks each is
// versioned with PaperStack, and the image build copies their ready-to-run part into the built-in
// plugins place. The examples stay in the repo.
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TestPluginsFolder, testManifest } from '../testing/plugins-folder.js';
import { paperstackVersion } from '../version.js';
import { officialPluginsOf, repoPluginsPath } from './official-plugins.js';
import { readPluginCatalogue } from './plugin-catalogue.js';
import { builtInPluginNames, shipBuiltInPlugins } from './ship-built-in-plugins.js';

const emptyFolder = () => mkdtemp(join(tmpdir(), 'paperstack-built-in-'));

/** A plugins folder holding an `ai` versioned with PaperStack 0.2.0, and an `ocr` with `fields` in its manifest. */
async function pluginsWithOcr(fields: Record<string, unknown>): Promise<string> {
  const folder = TestPluginsFolder.make();
  await folder.add('ai', {
    manifest: testManifest('ai', { version: '0.2.0', paperstack: '0.2.0' }),
  });
  await folder.add('ocr', { manifest: testManifest('ocr', fields) });
  return folder.path;
}

describe('shipping the built-in plugins', () => {
  it('copies only the listed plugins’ (AI’s and OCR’s) ready-to-run part, each reading as official, available and fitting this PaperStack', async () => {
    const place = await emptyFolder();
    const names = await builtInPluginNames();

    await shipBuiltInPlugins(repoPluginsPath, paperstackVersion, place);

    expect(names.toSorted()).toEqual(['ai', 'ocr']);
    expect((await readdir(place)).sort()).toEqual(names.toSorted());
    for (const name of names) {
      expect((await readdir(join(place, name))).sort()).toEqual([
        'dist',
        'manifest.json',
        'migrations',
        'package.json',
      ]);
    }
    const catalogue = await readPluginCatalogue(await emptyFolder(), paperstackVersion, place);
    expect(catalogue.unreadable).toEqual([]);
    expect(catalogue.plugins.map(({ manifest, fit }) => ({ name: manifest.name, fit }))).toEqual(
      names.toSorted().map((name) => ({ name, fit: { fits: true } })),
    );
    const official = await officialPluginsOf(repoPluginsPath);
    expect(catalogue.plugins.map((plugin) => official.of(plugin))).toEqual(names.map(() => 'yes'));
  });

  it('only checks, copying nothing, when given no place', async () => {
    await expect(shipBuiltInPlugins(repoPluginsPath, paperstackVersion)).resolves.toBeUndefined();
  });

  it('fails, saying what to change, when OCR’s version isn’t PaperStack’s', async () => {
    const plugins = await pluginsWithOcr({ version: '0.1.0', paperstack: '0.2.0' });

    await expect(shipBuiltInPlugins(plugins, '0.2.0')).rejects.toThrow(
      'The built-in plugin ocr must be versioned with PaperStack 0.2.0: its manifest.json has "version": "0.1.0"; set it to "0.2.0"',
    );
  });

  it('fails, saying what to change, when OCR’s paperstack range isn’t exactly PaperStack’s version', async () => {
    const plugins = await pluginsWithOcr({ version: '0.2.0', paperstack: '>=0.2.0' });

    await expect(shipBuiltInPlugins(plugins, '0.2.0')).rejects.toThrow(
      'The built-in plugin ocr must be versioned with PaperStack 0.2.0: its manifest.json has "paperstack": ">=0.2.0"; set it to "0.2.0"',
    );
  });

  it('fails when a built-in plugin is missing from the plugins folder', async () => {
    await expect(shipBuiltInPlugins(await emptyFolder(), '0.2.0')).rejects.toThrow(
      'The built-in plugin ai can’t be read from',
    );
  });
});
