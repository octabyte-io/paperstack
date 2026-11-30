// `pnpm license:check`: the license check, one step of `pnpm check` (ADR 0155). It keeps every part of
// the repository carrying the license the license rule table gives it, reading only files (no network,
// no Docker). Parts are placed by rule, not by a hand list:
//
// - the repository root: FSL-1.1-ALv2 in its LICENSE, covering everything with no LICENSE of its own;
// - a published workspace package (not `private`): Apache-2.0 in its LICENSE, and a README ending with
//   "Licensed under Apache-2.0";
// - a plugin (a workspace package with a `manifest.json`) on the api image's built-in plugins list
//   (`apps/api/built-in-plugins.json`): official, FSL-1.1-ALv2 in its LICENSE;
// - any other plugin: an example, MIT-0 in its LICENSE;
// - every other workspace package: core, FSL-1.1-ALv2 in `package.json` and no license file;
// - a scaffold's template (a `template/` folder holding a `package.json`): `UNLICENSED` and no license
//   file inside it, its files MIT-0 through a `LICENSE-template` next to it.
//
// A package with a Dockerfile builds an image, whose final stage carries the OCI license label. Each
// LICENSE is compared, line for line, with the canonical text in `license-texts/`, filled in with the core
// license's copyright line.
import { existsSync, globSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { coreLicense, publicPackageLicense } from '../packages/core-license/src/core-license.ts';

export type Spdx = 'FSL-1.1-ALv2' | 'Apache-2.0' | 'MIT-0';

const canonicalText = (spdx: Spdx) =>
  readFileSync(new URL(`license-texts/${spdx}.txt`, import.meta.url), 'utf8');

/** Each license's full text, as a LICENSE file holds it: the canonical text with only its own fields filled. */
export const licenseTexts: Record<Spdx, string> = {
  'FSL-1.1-ALv2': canonicalText('FSL-1.1-ALv2').replace(
    'Copyright ${year} ${licensor name}',
    coreLicense.copyrightLine,
  ),
  'Apache-2.0': `${coreLicense.copyrightLine}\n${canonicalText('Apache-2.0')}`,
  'MIT-0': canonicalText('MIT-0').replace(
    'Copyright <year> <copyright holders>',
    coreLicense.copyrightLine,
  ),
};

const licenseLabel = `org.opencontainers.image.licenses="${coreLicense.name}"`;
const apacheReadmeEnd = `Licensed under ${publicPackageLicense}`;
/** File names that hold a license, whatever their extension. */
const licenseFileName = /^(LICENSE|LICENCE|COPYING)(\.|$)/i;

interface Part {
  /** How problems name the part: its package name, and where it is. */
  readonly label: string;
  readonly folder: string;
  readonly license: Spdx | 'UNLICENSED';
  /** The license its own LICENSE file holds, or why it has none (and whether none may be in its subfolders). */
  readonly licenseFile: Spdx | { readonly none: string; readonly subfolders?: boolean };
  readonly readmeEnd?: string;
}

interface PackageJson {
  readonly name?: string;
  readonly private?: boolean;
  readonly license?: unknown;
}

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
export const readPackage = (folder: string) =>
  readJson(join(folder, 'package.json')) as PackageJson;

/** The workspace package folders, from the `packages` globs of `pnpm-workspace.yaml`, as pnpm lists them. */
export function workspaceFolders(root: string): string[] {
  const lines = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8').split('\n');
  const start = lines.findIndex((line) => /^packages:\s*$/.test(line));
  if (start === -1) return [];
  const patterns: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const item = /^\s+-\s+['"]?([^'"#\s]+)['"]?/.exec(line);
    if (item?.[1] !== undefined && !item[1].startsWith('!')) patterns.push(item[1]);
  }
  return patterns.flatMap((pattern) =>
    globSync(`${pattern}/package.json`, { cwd: root }).map((file) =>
      file.slice(0, -'/package.json'.length),
    ),
  );
}

/** The folders of the plugins built into the api image, as `apps/api/built-in-plugins.json` lists them. */
function officialPluginFolders(root: string): Set<string> {
  const file = join(root, 'apps/api/built-in-plugins.json');
  const names = existsSync(file) ? (readJson(file) as string[]) : [];
  return new Set(names.map((name) => `plugins/${name}`));
}

/** The workspace package in `folder`, placed by the rules above, with its scaffold template if it has one. */
function partsOf(root: string, folder: string, official: Set<string>): Part[] {
  const packageJson = readPackage(join(root, folder));
  const name = packageJson.name ?? folder;
  const label = `${name} (${folder})`;
  const parts: Part[] = [];
  if (packageJson.private !== true) {
    parts.push({
      label,
      folder,
      license: publicPackageLicense,
      licenseFile: publicPackageLicense,
      readmeEnd: apacheReadmeEnd,
    });
  } else if (existsSync(join(root, folder, 'manifest.json'))) {
    const spdx = official.has(folder) ? coreLicense.name : 'MIT-0';
    parts.push({ label, folder, license: spdx, licenseFile: spdx });
  } else {
    parts.push({
      label,
      folder,
      license: coreLicense.name,
      licenseFile: { none: 'the root LICENSE covers it' },
    });
  }
  const template = `${folder}/template`;
  if (existsSync(join(root, template, 'package.json'))) {
    parts.push({
      label: `${name} template (${template})`,
      folder: template,
      license: 'UNLICENSED',
      licenseFile: {
        none: 'the template files are MIT-0 through LICENSE-template',
        subfolders: true,
      },
    });
  }
  return parts;
}

/** Where `actual` first differs from `expected`, line by line, or `undefined` when they're the same. */
function firstDifference(actual: string, expected: string): string | undefined {
  if (actual === expected) return undefined;
  const have = actual.split('\n');
  const want = expected.split('\n');
  const index = want.findIndex((line, at) => have[at] !== line);
  const at = index === -1 ? want.length : index;
  if (at >= have.length)
    return `ends after line ${String(have.length)}; expected line ${String(at + 1)} ${JSON.stringify(want[at])}`;
  if (at >= want.length)
    return `goes on after line ${String(want.length)} with ${JSON.stringify(have[at])}`;
  return `line ${String(at + 1)} is ${JSON.stringify(have[at])}; expected ${JSON.stringify(want[at])}`;
}

/** What is wrong with the LICENSE file `file`, which must hold `spdx`'s full text. */
function licenseFileProblem(file: string, spdx: Spdx, path: string): string | undefined {
  if (!existsSync(file)) return `${path} is missing; expected the ${spdx} text`;
  const difference = firstDifference(readFileSync(file, 'utf8'), licenseTexts[spdx]);
  return difference && `${path} ${difference} (the ${spdx} text)`;
}

/** The license files anywhere in `folder`, as paths from it. */
function licenseFilesIn(folder: string, recursive: boolean): string[] {
  return readdirSync(folder, { recursive })
    .map(String)
    .filter((path) => !path.split('/').includes('node_modules'))
    .filter((path) => licenseFileName.test(path.split('/').at(-1) ?? ''));
}

/** The OCI license label problem of the Dockerfile in `folder`, if it has one: only its final stage counts. */
function imageProblem(folder: string): string | undefined {
  const file = join(folder, 'Dockerfile');
  if (!existsSync(file)) return undefined;
  const lines = readFileSync(file, 'utf8').replaceAll(/\\\n/g, ' ').split('\n');
  const finalStage = lines.slice(lines.findLastIndex((line) => /^FROM\s/i.test(line)));
  return finalStage.some((line) => /^LABEL\s/i.test(line) && line.includes(licenseLabel))
    ? undefined
    : `Dockerfile's final stage has no OCI license label; expected LABEL ${licenseLabel}`;
}

function partProblems(root: string, part: Part): string[] {
  const folder = join(root, part.folder);
  const problems: string[] = [];
  const { license } = readPackage(folder);
  if (license !== part.license) {
    const have =
      license === undefined ? 'has no "license"' : `has "license": ${JSON.stringify(license)}`;
    problems.push(`package.json ${have}; expected "${part.license}"`);
  }
  if (typeof part.licenseFile === 'string') {
    const problem = licenseFileProblem(join(folder, 'LICENSE'), part.licenseFile, 'LICENSE');
    if (problem) problems.push(problem);
  } else {
    const { none, subfolders = false } = part.licenseFile;
    for (const path of licenseFilesIn(folder, subfolders)) {
      problems.push(`has ${path}; expected no license file (${none})`);
    }
  }
  if (part.readmeEnd !== undefined) {
    const readme = join(folder, 'README.md');
    if (!existsSync(readme) || !readFileSync(readme, 'utf8').trimEnd().endsWith(part.readmeEnd)) {
      problems.push(`README.md does not end with "${part.readmeEnd}"`);
    }
  }
  if (existsSync(join(folder, 'template', 'package.json'))) {
    const problem = licenseFileProblem(
      join(folder, 'LICENSE-template'),
      'MIT-0',
      'LICENSE-template',
    );
    if (problem) problems.push(problem.replace('MIT-0 text', 'MIT-0 text next to template/'));
  }
  const image = imageProblem(folder);
  if (image) problems.push(image);
  return problems.map((problem) => `${part.label}: ${problem}`);
}

/**
 * Everything wrong with the licenses of the repository in `root`, one line each naming the part, what is
 * wrong and what is expected; empty when every part carries the license the rule table gives it.
 */
export function licenseProblems(root: string): string[] {
  const rootPackage = readPackage(root);
  const official = officialPluginFolders(root);
  const parts: Part[] = [
    {
      label: `${rootPackage.name ?? 'the root'} (the repository root)`,
      folder: '.',
      license: coreLicense.name,
      licenseFile: coreLicense.name,
    },
    ...workspaceFolders(root)
      .sort()
      .flatMap((folder) => partsOf(root, folder, official)),
  ];
  return parts.flatMap((part) => partProblems(root, part));
}

if (import.meta.main) {
  const problems = licenseProblems(process.cwd());
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(
      `pnpm license:check: ${String(problems.length)} license problem(s); see the license rule table in ADR 0155.`,
    );
    process.exit(1);
  }
  console.log('pnpm license:check: every part carries its license.');
}
