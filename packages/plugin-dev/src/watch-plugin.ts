import { type FSWatcher, watch } from 'node:fs';
import { join } from 'node:path';
import { type BuildResult, buildPlugin } from './build-plugin.js';
import { type CommandOutput, printManifestWarnings, secondsSince } from './paperstack.js';
import { NotAPluginProjectError, type PluginProject, readPluginProject } from './plugin-project.js';

/** How long the project must stay unchanged before a rebuild starts, so a burst of saves builds once. */
const settleMs = 200;

/** The files directly in the project's root that a rebuild follows. */
const rootFiles = new Set(['manifest.json', 'package.json']);

/** A test file, such as `src/index.test.ts`: never built, so changing one rebuilds nothing. */
const testFile = /\.test(-d)?\.[cm]?[jt]sx?$/;

/** What runs after each rebuild, whether it worked or not, before the next one may start. */
export type AfterRebuild = (result: BuildResult) => Promise<void>;

/** Runs one rebuild, prints how it went, then hands the result to `after`. */
async function rebuild(folder: string, output: CommandOutput, after: AfterRebuild): Promise<void> {
  const start = performance.now();
  let result: BuildResult;
  try {
    result = await buildPlugin(folder);
  } catch (error) {
    const errors = error instanceof NotAPluginProjectError ? error.message : String(error);
    result = { ok: false, errors };
  }
  if (result.ok) {
    output.out(`Rebuilt in ${secondsSince(start)}`);
    printManifestWarnings(result.project, output);
  } else output.err(result.errors.trimEnd());
  try {
    await after(result);
  } catch (error) {
    output.err(String(error));
  }
}

/**
 * Watches the plugin project at `folder` until `signal` fires, and builds it again (as
 * `paperstack build` does) each time a change under `src/`, `manifest.json`, `package.json`,
 * `migrations/` or the manifest's `ui.css` (and the folder holding it) has settled, printing "Rebuilt in 0.4 s" or the error output. Test files are
 * ignored. After each rebuild `after` runs (by default nothing), and the next rebuild waits for
 * it: changes during a rebuild and its `after` lead to exactly one more once both end.
 */
export function watchPlugin(
  folder: string,
  output: CommandOutput,
  signal: AbortSignal,
  after: AfterRebuild = () => Promise.resolve(),
): void {
  let timer: NodeJS.Timeout | undefined;
  let building = false;
  // How many changes have settled: one that settles during a rebuild makes one more run after it.
  let settled = 0;

  const run = async () => {
    building = true;
    let built: number;
    do {
      built = settled;
      await rebuild(folder, output, afterEach);
    } while (settled !== built && !signal.aborted);
    building = false;
  };
  const changed = () => {
    if (signal.aborted) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      settled++;
      if (!building) void run();
    }, settleMs);
  };

  const watchers = new Map<string, FSWatcher>();
  const follow = (subfolder: string) => {
    if (watchers.has(subfolder)) return;
    try {
      const watcher = watch(join(folder, subfolder), { recursive: true }, (_event, name) => {
        if (name === null || !testFile.test(name)) changed();
      });
      watcher.on('error', () => {
        watchers.delete(subfolder);
        watcher.close();
      });
      watchers.set(subfolder, watcher);
    } catch {
      // Not there (yet): the root's watcher follows it once it appears.
    }
  };
  // The folders followed whole: `src/`, `migrations/` and the one holding the manifest's `ui.css`.
  const subfolders = new Set(['src', 'migrations']);
  // The manifest's `ui.css` when it sits in the root, so it is followed like `manifest.json`.
  let rootCss: string | undefined;
  const followCss = (project: PluginProject) => {
    const css = project.ui.css;
    const [top] = css?.split(/[/\\]/) ?? [];
    rootCss = top === css ? top : undefined;
    if (top !== undefined && top !== css && !subfolders.has(top)) {
      subfolders.add(top);
      follow(top);
    }
  };
  readPluginProject(folder).then(followCss, () => undefined);
  const afterEach: AfterRebuild = (result) => {
    if (result.ok) followCss(result.project);
    return after(result);
  };

  for (const subfolder of subfolders) follow(subfolder);
  const root = watch(folder, (_event, name) => {
    if (name !== null && subfolders.has(name)) {
      follow(name);
      changed();
    } else if (name !== null && (rootFiles.has(name) || name === rootCss)) changed();
  });

  signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer);
      root.close();
      for (const watcher of watchers.values()) watcher.close();
    },
    { once: true },
  );
}
