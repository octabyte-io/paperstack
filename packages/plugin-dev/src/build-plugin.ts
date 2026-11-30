import { cp, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { build, formatMessages, type Message } from 'esbuild';
import ts from 'typescript';
import { type PluginProject, readPluginProject } from './plugin-project.js';
import { pluginUIBuild } from './ui-build.js';

/** What one build gave: the plugin's built folder, or the error output to print as it is. */
export type BuildResult =
  { ok: true; project: PluginProject; builtFolder: string } | { ok: false; errors: string };

/** The libraries PaperStack supplies when it runs a plugin, left as imports in the bundle. */
const suppliedLibraries = [
  '@octabyte-io/paperstack-plugin-sdk',
  '@octabyte-io/paperstack-plugin-sdk/*',
  'drizzle-orm',
  'drizzle-orm/*',
];

/** The plugin's server code. */
const entry = join('src', 'index.ts');

/** The plugin's UI code, built only when the project has it. */
const uiEntry = join('src', 'ui.tsx');

/** Where the UI file is built to, and so what the manifest's `ui.file` must name. */
const uiFile = 'dist/ui.js';

/**
 * The TypeScript errors in the files the `entries` reach, checked with the project's own
 * `tsconfig.json`, formatted as the compiler prints them; empty when there are none. Files nothing
 * imports from there, such as tests, are never checked.
 */
function typeErrors(folder: string, entries: string[]): string {
  const host: ts.FormatDiagnosticsHost = {
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: () => folder,
    getNewLine: () => '\n',
  };
  const configPath = join(folder, 'tsconfig.json');
  const config = ts.readConfigFile(configPath, (path) => ts.sys.readFile(path));
  if (config.error !== undefined) return ts.formatDiagnostics([config.error], host);
  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    folder,
    undefined,
    configPath,
  );
  if (parsed.errors.length > 0) return ts.formatDiagnostics(parsed.errors, host);
  const program = ts.createProgram({
    rootNames: entries.map((path) => join(folder, path)),
    // JSX is React's automatic runtime, as the UI build gives it, unless the project says otherwise.
    options: { jsx: ts.JsxEmit.ReactJSX, ...parsed.options, noEmit: true },
  });
  return ts.formatDiagnostics(ts.getPreEmitDiagnostics(program), host);
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

/** The error output of a failed esbuild run, as esbuild prints it. */
async function esbuildErrors(error: unknown): Promise<string> {
  const errors = (error as { errors?: Message[] }).errors;
  if (errors === undefined) return String(error);
  return (await formatMessages(errors, { kind: 'error' })).join('');
}

/** What's wrong with the manifest's `ui` for this project, in one line; undefined when nothing is. */
async function uiProblem(project: PluginProject, hasUI: boolean): Promise<string | undefined> {
  const { file, css } = project.ui;
  if (hasUI && file !== uiFile) {
    return `manifest.json's "ui.file" must be "${uiFile}": that is where src/ui.tsx is built.`;
  }
  if (!hasUI && file !== undefined) {
    return `manifest.json names "ui.file" ${file}, but there is no src/ui.tsx to build it from.`;
  }
  if (css === undefined) return undefined;
  const inside = relative(project.folder, resolve(project.folder, css));
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
    return `manifest.json's "ui.css" must be a file inside the plugin project: ${css}`;
  }
  if (!(await exists(join(project.folder, css)))) {
    return `manifest.json names "ui.css" ${css}, but there is no such file.`;
  }
  return undefined;
}

/** Bundles `src/ui.tsx` into `dist/ui.js` for the browser, reading React and `/ui` from the page. */
async function writeUIFile(project: PluginProject, target: string): Promise<void> {
  await build({
    absWorkingDir: project.folder,
    entryPoints: [uiEntry],
    outfile: join(target, uiFile),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2024',
    plugins: [pluginUIBuild()],
    logLevel: 'silent',
  });
}

/** Writes the plugin's ready-to-run folder into the empty folder `target`. */
async function writePluginFolder(
  project: PluginProject,
  target: string,
  hasUI: boolean,
): Promise<void> {
  await build({
    absWorkingDir: project.folder,
    entryPoints: [entry],
    outfile: join(target, 'dist', 'index.js'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    external: suppliedLibraries,
    // A bundled CommonJS library may `require` Node's own modules, which an ES module can't.
    banner: {
      js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);",
    },
    logLevel: 'silent',
  });
  if (hasUI) await writeUIFile(project, target);
  const packageJson = {
    name: project.packageName,
    version: project.packageVersion,
    type: 'module',
    main: 'dist/index.js',
  };
  await writeFile(join(target, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`);
  await cp(join(project.folder, 'manifest.json'), join(target, 'manifest.json'));
  const migrations = join(project.folder, 'migrations');
  if (await exists(migrations)) {
    await cp(migrations, join(target, 'migrations'), { recursive: true });
  }
  const { css } = project.ui;
  if (css !== undefined) {
    await mkdir(dirname(join(target, css)), { recursive: true });
    await cp(join(project.folder, css), join(target, css));
  }
}

/**
 * Builds the plugin project at `folder` into `build/<plugin name>/`: type-checks what
 * `src/index.ts` reaches, bundles it with every library but the ones PaperStack supplies into
 * `dist/index.js`, and writes the folder beside a trimmed `package.json`, `manifest.json` and any
 * `migrations/`. When there is a `src/ui.tsx`, what it reaches is checked along, and it is bundled
 * for the browser into `dist/ui.js` (which the manifest's `ui.file` must name) with React and the
 * SDK's `/ui` entry read from the page; a `ui.css` the manifest names is copied as it is. The
 * files are written elsewhere and moved in an entry at a time, each by one rename, so no file is
 * seen half written and the folder itself (which `paperstack dev` mounts) stays the same; an error
 * leaves the earlier build as it was. Throws `NotAPluginProjectError` when `folder` isn't a plugin
 * project.
 */
export async function buildPlugin(folder: string): Promise<BuildResult> {
  const project = await readPluginProject(folder);
  const hasUI = await exists(join(folder, uiEntry));
  const problem = await uiProblem(project, hasUI);
  if (problem !== undefined) return { ok: false, errors: problem };
  const errors = typeErrors(folder, hasUI ? [entry, uiEntry] : [entry]);
  if (errors !== '') return { ok: false, errors };
  const buildFolder = join(folder, 'build');
  const builtFolder = join(buildFolder, project.pluginName);
  const stamp = `${String(process.pid)}-${String(Date.now())}`;
  const next = join(buildFolder, `.${project.pluginName}.next-${stamp}`);
  const old = join(buildFolder, `.${project.pluginName}.old-${stamp}`);
  await mkdir(next, { recursive: true });
  try {
    await writePluginFolder(project, next, hasUI);
  } catch (error) {
    await rm(next, { recursive: true, force: true });
    return { ok: false, errors: await esbuildErrors(error) };
  }
  await swapContents(next, builtFolder, old);
  return { ok: true, project, builtFolder };
}

/**
 * Moves what the freshly written folder `next` holds into `builtFolder`, one top-level entry at a
 * time with a rename each, and `manifest.json` last; what an earlier build left there goes to `old`
 * and is removed. The folder itself is kept, never replaced: a running container's bind mount
 * holds on to the folder, so a replaced one would leave it reading the old, deleted copy.
 */
async function swapContents(next: string, builtFolder: string, old: string): Promise<void> {
  await mkdir(builtFolder, { recursive: true });
  await mkdir(old);
  const fresh = (await readdir(next)).sort(
    (a, b) => Number(a === 'manifest.json') - Number(b === 'manifest.json'),
  );
  for (const name of fresh) {
    if (await exists(join(builtFolder, name)))
      await rename(join(builtFolder, name), join(old, name));
    await rename(join(next, name), join(builtFolder, name));
  }
  for (const name of await readdir(builtFolder)) {
    if (!fresh.includes(name)) await rename(join(builtFolder, name), join(old, name));
  }
  await Promise.all([next, old].map((path) => rm(path, { recursive: true, force: true })));
}
