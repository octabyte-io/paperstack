// The npm packages that ship: every package installed in a `node_modules` folder (pnpm's `.pnpm`
// store and nested `node_modules` included, so platform packages such as sharp's libvips count too),
// the packages Next.js ships compiled into itself, and every package an esbuild bundle inlined, read
// from the bundle's metafile.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { type Component, licenseTextsIn, noticeTextsIn } from './component.ts';

/** An esbuild metafile, and the folder esbuild ran in (its input paths are relative to it). */
export interface Metafile {
  readonly file: string;
  readonly workingDir: string;
}

interface PackageJson {
  readonly name?: unknown;
  readonly version?: unknown;
  readonly license?: unknown;
  readonly licenses?: unknown;
}

const isFolder = (path: string) =>
  statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/** The license a package.json states: `license` as a string or `{ type }`, or the old `licenses` list. */
function statedLicense(json: PackageJson): string {
  const typeOf = (value: unknown): string =>
    typeof value === 'string'
      ? value
      : typeof value === 'object' &&
          value !== null &&
          'type' in value &&
          typeof value.type === 'string'
        ? value.type
        : '';
  if (json.license !== undefined) return typeOf(json.license).trim();
  if (Array.isArray(json.licenses)) {
    const types = json.licenses.map(typeOf).filter((type) => type !== '');
    return types.length > 1 ? `(${types.join(' OR ')})` : (types[0] ?? '');
  }
  return '';
}

/** The package in a folder, or nothing when the folder holds no named, versioned package. */
function packageIn(folder: string): Component | undefined {
  const file = join(folder, 'package.json');
  if (!existsSync(file)) return undefined;
  const json = JSON.parse(readFileSync(file, 'utf8')) as PackageJson;
  if (typeof json.name !== 'string' || typeof json.version !== 'string') return undefined;
  return {
    name: json.name,
    version: json.version,
    license: statedLicense(json),
    licenseTexts: licenseTextsIn(folder),
    noticeTexts: noticeTextsIn(folder),
    foundAt: folder,
  };
}

/** The package folders directly in a `node_modules` folder (scoped ones one level down). */
function packageFolders(nodeModules: string): string[] {
  return readdirSync(nodeModules)
    .filter((name) => !name.startsWith('.'))
    .sort()
    .flatMap((name) => {
      const folder = join(nodeModules, name);
      if (!name.startsWith('@')) return [folder];
      return isFolder(folder)
        ? readdirSync(folder)
            .sort()
            .map((inner) => join(folder, inner))
        : [];
    })
    .filter(isFolder);
}

/** Every package installed in a `node_modules` folder, each real folder read once. */
export function installedPackages(nodeModules: string): Component[] {
  const seen = new Set<string>();
  const found: Component[] = [];
  const walk = (folder: string): void => {
    const real = realpathSync(folder);
    if (seen.has(real)) return;
    seen.add(real);
    // pnpm's store: each package sits in `.pnpm/<name>@<version>/node_modules/`.
    const store = join(folder, '.pnpm');
    if (isFolder(store)) {
      for (const entry of readdirSync(store).sort()) {
        if (isFolder(join(store, entry, 'node_modules'))) walk(join(store, entry, 'node_modules'));
      }
    }
    for (const packageFolder of packageFolders(folder)) {
      const real = realpathSync(packageFolder);
      if (seen.has(real)) continue;
      seen.add(real);
      const component = packageIn(packageFolder);
      if (component !== undefined) found.push(component);
      if (component?.name === 'next') {
        found.push(...compiledIntoNext(packageFolder, component.version));
      }
      if (isFolder(join(packageFolder, 'node_modules'))) walk(join(packageFolder, 'node_modules'));
    }
  };
  walk(nodeModules);
  return found;
}

/**
 * The packages Next.js ships compiled into itself (`next/dist/compiled/<name>`), some of which reach
 * the browser. Their package.json files often state no version, and each is listed as compiled into
 * this Next.js version; a copy that states no license but carries its license file is listed with
 * that file, as `NOASSERTION`. A folder with no license of its own (no license field, no license
 * file) is Next.js's own code, which Next.js's own entry covers.
 */
function compiledIntoNext(nextFolder: string, nextVersion: string): Component[] {
  const compiled = join(nextFolder, 'dist', 'compiled');
  if (!isFolder(compiled)) return [];
  return packageFolders(compiled).flatMap((folder): Component[] => {
    const file = join(folder, 'package.json');
    if (!existsSync(file)) return [];
    const json = JSON.parse(readFileSync(file, 'utf8')) as PackageJson;
    const licenseTexts = licenseTextsIn(folder);
    const stated = statedLicense(json);
    if (typeof json.name !== 'string' || (stated === '' && licenseTexts.length === 0)) return [];
    return [
      {
        name: json.name,
        version: typeof json.version === 'string' ? json.version : '',
        compiledInto: `next ${nextVersion}`,
        license: stated === '' ? 'NOASSERTION' : stated,
        licenseTexts,
        noticeTexts: noticeTextsIn(folder),
        foundAt: folder,
      },
    ];
  });
}

/** The package folder an input path of a bundle sits in: up to the package name after its last `node_modules`. */
function packageFolderOf(input: string): string | undefined {
  const parts = input.split('/');
  const at = parts.lastIndexOf('node_modules');
  if (at === -1) return undefined;
  const nameParts = parts[at + 1]?.startsWith('@') === true ? 2 : 1;
  if (parts.length <= at + nameParts) return undefined;
  return parts.slice(0, at + 1 + nameParts).join('/');
}

/** Every package whose code an esbuild bundle inlined, from the bundle's metafile. */
export function bundledPackages({ file, workingDir }: Metafile): Component[] {
  const metafile = JSON.parse(readFileSync(file, 'utf8')) as { inputs?: Record<string, unknown> };
  const folders = new Set<string>();
  for (const input of Object.keys(metafile.inputs ?? {})) {
    const folder = packageFolderOf(input);
    if (folder !== undefined) folders.add(resolve(workingDir, folder));
  }
  return [...folders].sort().flatMap((folder) => {
    const component = packageIn(folder);
    if (component === undefined) throw new Error(`${file} names ${folder}, which holds no package`);
    return [component];
  });
}
