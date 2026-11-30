// Official plugins (ADR 0090): the plugins whose screens show directly in PaperStack's page. A
// plugin is official when its name is on this fixed list and its UI files are byte for byte the
// ones this PaperStack was built with: the build works out the fingerprints of the UI files in the
// repo's own `plugins/` folder and ships them beside the api's code. A plugin with no UI file is
// official by its name alone, since there is nothing of it to check. Only UI files count, never
// the server code, the manifest or the settings, and being official changes nothing about what a
// plugin may do.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { paperstackVersion } from '../version.js';
import { type FoundPlugin, readPluginCatalogue } from './plugin-catalogue.js';
import type { PluginUIFileKind } from './plugin-ui-files.js';

/**
 * The names of the official plugins, fixed in PaperStack's code: AI and OCR, built into the api
 * image (ADR 0118), and the examples Auto-tag by file type and Hello, which stay in the repo. Every
 * plugin built into the image (`built-in-plugins.json`) must be on it; shipping them checks it in a
 * test.
 */
const officialPluginNames: ReadonlySet<string> = new Set(['ai', 'auto-tag', 'hello', 'ocr']);

/** The fingerprints of each official plugin's UI files as built, by plugin name. */
export type BuiltUIFingerprints = Record<string, Partial<Record<PluginUIFileKind, string>>>;

/**
 * Whether a plugin is official: `yes`; `not_the_official_copy`, an official name whose UI files
 * aren't the built ones; or `no`, a name not on the list.
 */
export type Officialness = 'yes' | 'not_the_official_copy' | 'no';

/** Tells official plugins by name and by the UI files this PaperStack was built with. */
export class OfficialPlugins {
  constructor(private readonly built: BuiltUIFingerprints) {}

  /** Whether `plugin`, as its folder was read, is official. */
  of({ manifest, ui }: Pick<FoundPlugin, 'manifest' | 'ui'>): Officialness {
    if (!officialPluginNames.has(manifest.name)) return 'no';
    if (ui.file === undefined && ui.css === undefined) return 'yes';
    const built = this.built[manifest.name] ?? {};
    const same = (['file', 'css'] as const).every((kind) => built[kind] === ui[kind]?.fingerprint);
    return same ? 'yes' : 'not_the_official_copy';
  }
}

/** The UI file fingerprints of each official plugin readable in the plugins folder `path`. */
export async function builtUIFingerprintsOf(path: string): Promise<BuiltUIFingerprints> {
  const catalogue = await readPluginCatalogue(path, paperstackVersion);
  return Object.fromEntries(
    catalogue.plugins
      .filter(({ manifest }) => officialPluginNames.has(manifest.name))
      .map(({ manifest, ui }) => [
        manifest.name,
        Object.fromEntries(Object.entries(ui).map(([kind, file]) => [kind, file.fingerprint])),
      ]),
  );
}

/** Official plugins as built from the plugins folder `path` (a build, or a test's stand-in for one). */
export const officialPluginsOf = async (path: string): Promise<OfficialPlugins> =>
  new OfficialPlugins(await builtUIFingerprintsOf(path));

/** The file the build writes the fingerprints into, beside the api's compiled code (`dist/`). */
export const builtFingerprintsFile = new URL('../official-plugin-ui.json', import.meta.url);

/** The repo's own plugins folder, which the build works the fingerprints out from. */
export const repoPluginsPath = fileURLToPath(new URL('../../../../plugins', import.meta.url));

/**
 * Official plugins as this PaperStack was built: from the fingerprints the build shipped; when it
 * shipped none (running from the repo's source, or a `pnpm dev` build), from the repo's plugins
 * folder as it is now, so the copy being edited counts once rebuilt and the api restarted.
 */
export async function builtOfficialPlugins(): Promise<OfficialPlugins> {
  let text: string;
  try {
    text = await readFile(builtFingerprintsFile, 'utf8');
  } catch {
    return officialPluginsOf(repoPluginsPath);
  }
  return new OfficialPlugins(JSON.parse(text) as BuiltUIFingerprints);
}
