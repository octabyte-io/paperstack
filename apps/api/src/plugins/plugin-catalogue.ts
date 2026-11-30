// The plugin catalogue (ADR 0064, ADR 0069): what the plugins folder holds, and the built-in plugins
// place inside the image when there is one (ADR 0118), read once at start-up by both the api and
// the worker. Each subfolder is read as data only (its `manifest.json` and the
// `main` of its `package.json`); no plugin code is ever loaded here. Reading never throws: a folder
// that isn't a working plugin is listed as one that can't be read, with every problem it has.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { type PluginMigration, pluginMigrationsOf } from '@paperstack/plugin-data';
import {
  checkManifest,
  type PaperStackFit,
  paperstackFit,
  type PluginManifest,
  type SentVersions,
} from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { misfitLine } from '@octabyte-io/paperstack-plugin-sdk/core';
import { SentEvents } from '../events/sent-events.js';
import type { DataHold } from './plugin-data-upgrades.js';
import { type PluginUIFiles, readPluginUIFiles } from './plugin-ui-files.js';

/**
 * Where plugins are read from: the plugins folder (`PLUGINS_PATH`), and the built-in plugins place
 * (`BUILT_IN_PLUGINS_PATH`, ADR 0118), which only the published image has.
 */
export interface PluginPlaces {
  readonly mounted: string;
  readonly builtIn?: string;
}

/** A plugin whose folder could be read: its checked manifest, and whether it fits this PaperStack. */
export interface FoundPlugin {
  /** The subfolder's name, which need not match the plugin's. */
  readonly folder: string;
  /** The subfolder's full path. */
  readonly path: string;
  readonly manifest: PluginManifest;
  /** The full path of the file its code starts in (its `package.json`'s `main`), never loaded here. */
  readonly main: string;
  /** Its plugin migrations, oldest first (ADR 0066); none for a plugin that keeps no data. */
  readonly migrations: readonly PluginMigration[];
  /** Its UI files (ADR 0096), as read at start-up; none when its manifest names none. */
  readonly ui: PluginUIFiles;
  readonly fit: PaperStackFit;
}

/** A subfolder that isn't a working plugin ("Can't be read"), with every problem it has. */
export interface UnreadableFolder {
  readonly folder: string;
  readonly problems: readonly string[];
  /** The plugin name its manifest gives, when it gives one, so an installed plugin is known. */
  readonly name?: string;
  /**
   * Set when the folder itself can be read but the plugin is held off by its data (its update
   * failed, or its data is newer than it), which its problems tell.
   */
  readonly heldBy?: DataHold['state'];
}

/** What the plugins folder and the built-in plugins place held at start-up. */
export class PluginCatalogue {
  constructor(
    /** The running PaperStack's version, every plugin's `paperstack` range is checked against. */
    readonly paperstackVersion: string,
    /** Every readable plugin, fitting or not, by name. */
    readonly plugins: readonly FoundPlugin[],
    /** Every folder that can't be read, by folder name. */
    readonly unreadable: readonly UnreadableFolder[],
    /** Why the plugins folder or the built-in place couldn't be listed (say, it is missing). */
    private readonly placeProblems: readonly string[] = [],
  ) {}

  /** The readable plugin named `name`, if any. */
  find(name: string): FoundPlugin | undefined {
    return this.plugins.find((plugin) => plugin.manifest.name === name);
  }
  /** What to warn about at start-up: each folder that can't be read, each plugin that doesn't fit. */
  warnings(): string[] {
    return [
      ...this.placeProblems,
      ...this.unreadable.map(
        ({ folder, problems }) =>
          `The plugin folder ${folder} can’t be read: ${problems.join('; ')}`,
      ),
      ...this.plugins.flatMap(({ manifest, fit }) =>
        fit.fits ? [] : [misfitLine(manifest.displayName, fit)],
      ),
    ];
  }
}

/** A subfolder read as a plugin, before names are compared. */
interface ReadPlugin {
  readonly folder: string;
  readonly path: string;
  readonly manifest: PluginManifest;
  readonly main: string;
  readonly migrations: readonly PluginMigration[];
  readonly ui: PluginUIFiles;
}

/** A folder's own read: a plugin, or the problems that keep it from being one. */
type FolderRead = ReadPlugin | UnreadableFolder;

const isUnreadable = (read: FolderRead): read is UnreadableFolder => 'problems' in read;

/** A JSON file's value, or the problem with it. */
async function readJson(
  path: string,
  file: string,
): Promise<{ value: unknown } | { problem: string }> {
  let text: string;
  try {
    text = await readFile(join(path, file), 'utf8');
  } catch {
    return { problem: `${file} is missing` };
  }
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return { problem: `${file} is not valid JSON` };
  }
}

/** Whether `path` is (or links to) a file, or a folder when `folder` is set. */
const isA = (path: string, folder = false): Promise<boolean> =>
  stat(path).then(
    (found) => (folder ? found.isDirectory() : found.isFile()),
    () => false,
  );

/** Where the plugin's code starts (Node's own default `index.js` without a `main`), or the problem. */
async function mainOf(path: string): Promise<{ main: string } | { problem: string }> {
  const packageJson = await readJson(path, 'package.json');
  if ('problem' in packageJson) return packageJson;
  const { value } = packageJson;
  const main =
    typeof value === 'object' && value !== null && 'main' in value ? value.main : 'index.js';
  if (typeof main !== 'string' || main === '') {
    return { problem: '"main" in package.json must be a file path' };
  }
  return (await isA(join(path, main)))
    ? { main: join(path, main) }
    : { problem: `"main" points at ${main}, which is missing` };
}

/** The `name` a manifest that can't be read gives, if it gives one as text. */
const nameIn = (manifest: unknown): string | undefined =>
  typeof manifest === 'object' &&
  manifest !== null &&
  'name' in manifest &&
  typeof manifest.name === 'string'
    ? manifest.name
    : undefined;

/**
 * Reads one subfolder as data: its `package.json`'s `main`, its checked manifest, its plugin
 * migrations and the UI files its manifest names.
 */
async function readFolder(
  pluginsPath: string,
  folder: string,
  sent: SentVersions,
): Promise<FolderRead> {
  const path = join(pluginsPath, folder);
  const main = await mainOf(path);
  const migrations = await pluginMigrationsOf(path);
  const manifestJson = await readJson(path, 'manifest.json');
  const check = 'problem' in manifestJson ? undefined : checkManifest(manifestJson.value, sent);
  const ui = check?.ok === true ? await readPluginUIFiles(path, check.manifest) : undefined;
  if (
    'problem' in main ||
    'problem' in migrations ||
    check?.ok !== true ||
    !ui ||
    'problems' in ui
  ) {
    const problems = [
      ...('problem' in main ? [main.problem] : []),
      ...('problem' in migrations ? [migrations.problem] : []),
      ...('problem' in manifestJson ? [manifestJson.problem] : []),
      ...(check?.ok === false ? check.problems : []),
      ...(ui && 'problems' in ui ? ui.problems : []),
    ];
    const name = 'value' in manifestJson ? nameIn(manifestJson.value) : undefined;
    return { folder, problems, ...(name === undefined ? {} : { name }) };
  }
  return {
    folder,
    path,
    manifest: check.manifest,
    main: main.main,
    migrations: migrations.migrations,
    ui: ui.files,
  };
}

/** Each subfolder's name, in name order; dot folders (`.git`, ...) and plain files are skipped. */
async function subfolders(pluginsPath: string): Promise<string[]> {
  const entries = await readdir(pluginsPath, { withFileTypes: true });
  const folders: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    // A symbolic link to a folder counts as a folder.
    const isFolder =
      entry.isDirectory() ||
      (entry.isSymbolicLink() && (await isA(join(pluginsPath, entry.name), true)));
    if (isFolder) folders.push(entry.name);
  }
  return folders.sort((a, b) => a.localeCompare(b));
}

const countWords = ['', 'One', 'Two', 'Three', 'Four', 'Five'];

/**
 * The shortest loop of needs from `start` back to itself among `plugins` (by name), as the names
 * along it (`[report, auto-tag, report]`), if `start` needs itself through others.
 */
function loopThrough(
  start: string,
  plugins: ReadonlyMap<string, ReadPlugin>,
): string[] | undefined {
  const needsOf = (name: string) =>
    Object.keys(plugins.get(name)?.manifest.requires ?? {}).filter((need) => plugins.has(need));
  const cameFrom = new Map<string, string>();
  const waiting = [start];
  for (let name = waiting.shift(); name !== undefined; name = waiting.shift()) {
    for (const need of needsOf(name)) {
      if (need === start) {
        const path = [name];
        for (let back = cameFrom.get(name); back !== undefined; back = cameFrom.get(back)) {
          path.unshift(back);
        }
        return [...path, start];
      }
      if (!cameFrom.has(need)) {
        cameFrom.set(need, name);
        waiting.push(need);
      }
    }
  }
  return undefined;
}

/**
 * Each of `plugins` (readable, with unique names) in a loop of needs is unreadable, with one problem
 * naming its loop; the rest stay readable, even those needing a loop member.
 */
function withoutLoops(plugins: readonly ReadPlugin[]): {
  readable: ReadPlugin[];
  inLoops: UnreadableFolder[];
} {
  const byName = new Map(plugins.map((plugin) => [plugin.manifest.name, plugin]));
  const readable: ReadPlugin[] = [];
  const inLoops: UnreadableFolder[] = [];
  for (const plugin of plugins) {
    const { name } = plugin.manifest;
    const loop = loopThrough(name, byName);
    if (loop === undefined) readable.push(plugin);
    else
      inLoops.push({
        folder: plugin.folder,
        problems: [`Needs itself through ${loop.join(' → ')}`],
        name,
      });
  }
  return { readable, inLoops };
}

/** The problem a mounted plugin named like a built-in one is listed with (ADR 0118). */
const builtInNameProblem = 'The name belongs to a plugin built into PaperStack';

/** Each subfolder's own read in one plugins place, or `undefined` when it can't be listed. */
async function readPlace(path: string, sent: SentVersions): Promise<FolderRead[] | undefined> {
  let folders: string[];
  try {
    folders = await subfolders(path);
  } catch {
    return undefined;
  }
  return Promise.all(folders.map((folder) => readFolder(path, folder, sent)));
}

/** The plugin name a folder's read gives, if any. */
const nameOf = (read: FolderRead): string | undefined =>
  isUnreadable(read) ? read.name : read.manifest.name;

/**
 * The reads of one place split into plugins with names unique in it and folders that can't be
 * read: two or more folders holding plugins of the same name are all unreadable.
 */
function byUniqueName(reads: readonly FolderRead[]): {
  named: ReadPlugin[];
  unreadable: UnreadableFolder[];
} {
  const found = reads.filter((read): read is ReadPlugin => !isUnreadable(read));
  const timesNamed = (name: string) => found.filter((read) => read.manifest.name === name).length;
  const named: ReadPlugin[] = [];
  const unreadable: UnreadableFolder[] = [];
  for (const read of reads) {
    if (isUnreadable(read)) {
      unreadable.push(read);
      continue;
    }
    const { name } = read.manifest;
    const times = timesNamed(name);
    if (times > 1) {
      const count = countWords[times] ?? String(times);
      unreadable.push({
        folder: read.folder,
        problems: [`${count} plugins are named ${name}`],
        name,
      });
    } else {
      named.push(read);
    }
  }
  return { named, unreadable };
}

/**
 * Reads every subfolder of the plugins folder `pluginsPath` and, when set, of the built-in plugins
 * place `builtInPath` (ADR 0118) as data, and checks each plugin against PaperStack
 * `paperstackVersion`, its events against `sentEvents` (the events this PaperStack sends unless
 * a test passes its own). Two or more folders of one place holding plugins of the same name are all
 * unreadable. A plugin in the plugins folder named like one in the built-in place is unreadable,
 * and the built-in one is used. Never throws: a place that can't be listed (say, missing) holds no
 * plugins.
 */
export async function readPluginCatalogue(
  pluginsPath: string,
  paperstackVersion: string,
  builtInPath?: string,
  sentEvents = new SentEvents(),
): Promise<PluginCatalogue> {
  const sent = sentEvents.versionsByName(paperstackVersion);
  const builtIn = builtInPath === undefined ? [] : await readPlace(builtInPath, sent);
  const mounted = await readPlace(pluginsPath, sent);
  const placeProblems = [
    ...(builtIn === undefined
      ? [
          `The built-in plugins place ${String(builtInPath)} can’t be read, so no built-in plugins were found`,
        ]
      : []),
    ...(mounted === undefined
      ? [`The plugins folder ${pluginsPath} can’t be read, so no plugins were found`]
      : []),
  ];
  const builtInReads = builtIn ?? [];
  const builtInNames = new Set(builtInReads.flatMap((read) => nameOf(read) ?? []));
  const mountedReads = (mounted ?? []).map((read): FolderRead =>
    !isUnreadable(read) && builtInNames.has(read.manifest.name)
      ? { folder: read.folder, problems: [builtInNameProblem], name: read.manifest.name }
      : read,
  );
  const places = [byUniqueName(builtInReads), byUniqueName(mountedReads)];
  const { readable, inLoops } = withoutLoops(places.flatMap(({ named }) => named));
  const unreadable = [...places.flatMap((place) => place.unreadable), ...inLoops];
  unreadable.sort((a, b) => a.folder.localeCompare(b.folder));
  const plugins = readable
    .map((read) => ({ ...read, fit: paperstackFit(read.manifest.paperstack, paperstackVersion) }))
    .sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  return new PluginCatalogue(paperstackVersion, plugins, unreadable, placeProblems);
}
