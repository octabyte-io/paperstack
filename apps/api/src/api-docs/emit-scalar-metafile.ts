import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Runs from the compiled build (`dist/`), right after the build copies Scalar's one-file browser
// bundle: writes, for the notices generator (ADR 0155), a metafile in esbuild's shape naming every
// package that bundle inlined. Scalar builds the bundle itself, so its source map is what tells:
// each package it names is found in the dependency tree installed under Scalar's package (every
// version found there, so none is missed). A package found nowhere stops the build.

interface PackageJson {
  readonly name: string;
  readonly dependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
}

const apiFolder = fileURLToPath(new URL('../../', import.meta.url));
const scalarFolder = realpathSync(
  join(dirname(createRequire(import.meta.url).resolve('@scalar/api-reference')), '..'),
);
const metafile = join(apiFolder, 'metafiles', 'scalar.json');

/** The package each source of the bundle comes from. Scalar's own repo packages sit beside its folder. */
function packageOf(source: string): string {
  const inModules = source.lastIndexOf('node_modules/');
  if (inModules !== -1) {
    const [scope = '', name = ''] = source.slice(inModules + 'node_modules/'.length).split('/');
    return scope.startsWith('@') ? `${scope}/${name}` : scope;
  }
  // `../../src/…` is the api reference package itself; `../../../<name>/…` its sibling `@scalar/<name>`.
  const [, ups = '', name = ''] = /^((?:\.\.\/)+)([^/]+)\//.exec(source) ?? [];
  return ups.length === '../../'.length ? '@scalar/api-reference' : `@scalar/${name}`;
}

/** The folder a package is installed in as seen from `folder`, the way Node looks it up. */
function installedFrom(folder: string, name: string): string | undefined {
  for (let at = folder; ; at = dirname(at)) {
    const candidate = join(at, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    if (at === dirname(at)) return undefined;
  }
}

/** Every package folder installed under Scalar's package, by package name. */
function installedTree(): Map<string, Set<string>> {
  const byName = new Map<string, Set<string>>();
  const seen = new Set<string>();
  const waiting = [scalarFolder];
  for (let folder = waiting.pop(); folder !== undefined; folder = waiting.pop()) {
    if (seen.has(folder)) continue;
    seen.add(folder);
    const json = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as PackageJson;
    byName.set(json.name, (byName.get(json.name) ?? new Set()).add(folder));
    const needs = { ...json.dependencies, ...json.optionalDependencies, ...json.peerDependencies };
    for (const name of Object.keys(needs)) {
      const found = installedFrom(folder, name);
      if (found !== undefined) waiting.push(found);
    }
  }
  return byName;
}

const sourceMap = JSON.parse(
  readFileSync(join(scalarFolder, 'dist/browser/standalone.js.map'), 'utf8'),
) as { sources: string[] };
const bundled = [...new Set(sourceMap.sources.map(packageOf))].sort();
const tree = installedTree();
const missing = bundled.filter((name) => !tree.has(name));
if (missing.length > 0) {
  throw new Error(`Scalar's bundle inlines packages not installed under it: ${missing.join(', ')}`);
}
const inputs = Object.fromEntries(
  bundled
    .flatMap((name) => [...(tree.get(name) ?? [])])
    .sort()
    .map((folder) => [relative(apiFolder, join(folder, 'package.json')), {}]),
);
mkdirSync(dirname(metafile), { recursive: true });
writeFileSync(metafile, `${JSON.stringify({ inputs }, null, 2)}\n`);
