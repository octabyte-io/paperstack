import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

/** Which containers a rebuilt plugin folder needs restarted for PaperStack to take it in. */
export type Restart = 'none' | 'worker' | 'api-and-worker';

/** What a built plugin folder holds, as {@link reloadDecision} compares it. */
export interface LoadedFolder {
  /** Each file's path inside the folder (with `/`) and its content's hash. */
  files: ReadonlyMap<string, string>;
  /** The plugin's name in its `manifest.json`; undefined when it names none. */
  pluginName: string | undefined;
  /** The UI file and the UI CSS the manifest names, as paths inside the folder. */
  uiFiles: readonly string[];
}

/** What a rebuild needs: the restart, the lines to print before it, and whether the UI changed. */
export interface ReloadDecision {
  restart: Restart;
  warnings: string[];
  /** The UI file or its CSS changed: the browser needs a refresh once the api restarted. */
  uiChanged: boolean;
}

/** The server code: the one file only the worker runs. */
const serverCode = 'dist/index.js';

/** The manifest's `name` and its `ui.file` and `ui.css`, from the text of a `manifest.json`. */
function manifestParts(text: string | undefined): Omit<LoadedFolder, 'files'> {
  let manifest: unknown;
  try {
    manifest = JSON.parse(text ?? '');
  } catch {
    return { pluginName: undefined, uiFiles: [] };
  }
  const { name, ui } = (typeof manifest === 'object' && manifest !== null ? manifest : {}) as {
    name?: unknown;
    ui?: { file?: unknown; css?: unknown };
  };
  const uiFiles = [ui?.file, ui?.css].filter((path): path is string => typeof path === 'string');
  return {
    pluginName: typeof name === 'string' ? name : undefined,
    uiFiles: uiFiles.map((path) => path.replace(/^\.\//, '')),
  };
}

/** Reads the built plugin folder at `folder` into what {@link reloadDecision} compares. */
export async function readLoadedFolder(folder: string): Promise<LoadedFolder> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = new Map<string, string>();
  let manifest: string | undefined;
  for (const entry of entries.filter((each) => each.isFile())) {
    const path = join(entry.parentPath, entry.name);
    const content = await readFile(path);
    const inside = relative(folder, path).split(sep).join('/');
    if (inside === 'manifest.json') manifest = content.toString('utf8');
    files.set(inside, createHash('sha256').update(content).digest('hex'));
  }
  return { files, ...manifestParts(manifest) };
}

/** The line for a migration that changed after PaperStack ran it. */
const editedMigration = (path: string) =>
  `${path} changed after it ran: the change is ignored. ` +
  'Add a new migration file, or run paperstack dev --fresh to start over with empty data.';

const renamed = "The plugin's name changed. Press Ctrl+C and run paperstack dev again.";

/**
 * What going from the plugin folder PaperStack last loaded (`last`) to a newly built one (`next`)
 * needs. The restart is the worker alone when only the server code changed, the api and the worker
 * when anything else did (the manifest, the version, a migration, the UI file or its CSS), and none
 * when nothing did; the web container never needs one. A migration in both whose content changed
 * is warned about (the api never runs it again, and nothing is wiped). A renamed plugin restarts
 * nothing: its folder is mounted by name, so only a new `paperstack dev` takes it in.
 */
export function reloadDecision(last: LoadedFolder, next: LoadedFolder): ReloadDecision {
  if (last.pluginName !== next.pluginName) {
    return { restart: 'none', warnings: [renamed], uiChanged: false };
  }
  const paths = new Set([...last.files.keys(), ...next.files.keys()]);
  const changed = [...paths].filter((path) => last.files.get(path) !== next.files.get(path));
  const warnings = changed
    .filter(
      (path) => path.startsWith('migrations/') && last.files.has(path) && next.files.has(path),
    )
    .sort()
    .map(editedMigration);
  const uiFiles = new Set([...last.uiFiles, ...next.uiFiles]);
  const uiChanged =
    changed.some((path) => uiFiles.has(path)) || last.uiFiles.join() !== next.uiFiles.join();
  const restart =
    changed.length === 0
      ? 'none'
      : changed.every((path) => path === serverCode)
        ? 'worker'
        : 'api-and-worker';
  return { restart, warnings, uiChanged };
}
