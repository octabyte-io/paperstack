// Auto-tag is a template people copy out of this repo, so it may lean on nothing in the repo but
// the public plugin SDK and the dev package that builds it (as in every plugin project): no other
// workspace package as a dependency, and no import reaching one.
// At run time PaperStack supplies the SDK and drizzle-orm (which plugin data is written with).
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const sdk = '@octabyte-io/paperstack-plugin-sdk';

/** The packages PaperStack supplies a plugin's imports of, entries such as `/data` included. */
const supplied = [sdk, 'drizzle-orm'];

const isSupplied = (specifier: string) =>
  supplied.some((name) => specifier === name || specifier.startsWith(`${name}/`));

/** Tooling only: the repo's shared lint, test and TypeScript settings, never imported by `src`. */
const repoTooling = '@paperstack/config';

/** The `paperstack` command's package: a dev dependency of every plugin project, which builds it. */
const devPackage = '@octabyte-io/paperstack-plugin-dev';

const isDevPackage = (specifier: string) =>
  specifier === devPackage || specifier.startsWith(`${devPackage}/`);

const runtimeFields = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;

/** Whether `specifier` names a package of this repo (its own scopes) other than the SDK. */
const isOtherRepoPackage = (specifier: string) =>
  /^@(paperstack|octabyte-io)\//.test(specifier) &&
  specifier !== sdk &&
  !specifier.startsWith(`${sdk}/`);

/** Every `.ts` file under `folder`, as paths. */
function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => join(folder, file));
}

/**
 * What ties the plugin in `folder` to the repo, one line each: a runtime dependency other than
 * what PaperStack supplies, a workspace dev dependency other than the SDK, the dev package and the repo's tooling,
 * and an import in `src` of another repo package (the dev package allowed in tests) or of a file outside the plugin's folder. Plugin code (not its
 * tests) may import only what PaperStack supplies, Node's own modules and its own files.
 */
function repoTiesOf(folder: string): string[] {
  const ties: string[] = [];
  const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as Record<
    string,
    Record<string, string> | undefined
  >;
  for (const field of runtimeFields) {
    for (const name of Object.keys(pkg[field] ?? {})) {
      if (!supplied.includes(name)) ties.push(`package.json ${field} has ${name}`);
    }
  }
  for (const [name, version] of Object.entries(pkg.devDependencies ?? {})) {
    if (
      version.startsWith('workspace:') &&
      name !== sdk &&
      name !== repoTooling &&
      name !== devPackage
    ) {
      ties.push(`package.json devDependencies has ${name}`);
    }
  }
  const src = join(folder, 'src');
  for (const file of sourceFiles(src)) {
    const shown = relative(folder, file);
    const isTest = file.endsWith('.test.ts');
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
    for (const { fileName: specifier } of importedFiles) {
      if (specifier.startsWith('.')) {
        const target = relative(folder, resolve(dirname(file), specifier));
        if (target.startsWith('..')) ties.push(`${shown} imports ${specifier}, outside the plugin`);
      } else if (isOtherRepoPackage(specifier) && !(isTest && isDevPackage(specifier))) {
        ties.push(`${shown} imports ${specifier}`);
      } else if (!isTest && !isSupplied(specifier) && !specifier.startsWith('node:')) {
        ties.push(`${shown} imports ${specifier}, which PaperStack doesn’t supply`);
      }
    }
  }
  return ties;
}

const pluginFolder = fileURLToPath(new URL('..', import.meta.url));

describe('auto-tag stands alone', () => {
  it('depends on and imports nothing from the repo but the plugin SDK', () => {
    expect(repoTiesOf(pluginFolder)).toEqual([]);
  });

  it('names each tie to the repo a copied plugin would break on', () => {
    const folder = mkdtempSync(join(tmpdir(), 'auto-tag-ties-'));
    mkdirSync(join(folder, 'src'));
    writeFileSync(
      join(folder, 'package.json'),
      JSON.stringify({
        dependencies: { '@paperstack/storage': 'workspace:*' },
        peerDependencies: { [sdk]: 'workspace:*' },
        devDependencies: {
          [repoTooling]: 'workspace:*',
          [devPackage]: 'workspace:*',
          '@paperstack/ui': 'workspace:*',
        },
      }),
    );
    writeFileSync(
      join(folder, 'src/index.ts'),
      [
        `import { definePlugin } from '${sdk}';`,
        "import { readFile } from 'node:fs/promises';",
        "import { own } from './own.js';",
        "import { clock } from '../../../apps/api/src/clock/clock.js';",
        "import { PaperStack } from '@octabyte-io/paperstack-api-client';",
        `import { pluginUIBuild } from '${devPackage}/ui-build';`,
        "import semver from 'semver';",
      ].join('\n'),
    );
    writeFileSync(
      join(folder, 'src/index.test.ts'),
      `import { it } from 'vitest';\nimport { sharedObjectName } from '${devPackage}/ui-build';\n`,
    );

    expect(repoTiesOf(folder)).toEqual([
      'package.json dependencies has @paperstack/storage',
      'package.json devDependencies has @paperstack/ui',
      'src/index.ts imports ../../../apps/api/src/clock/clock.js, outside the plugin',
      'src/index.ts imports @octabyte-io/paperstack-api-client',
      'src/index.ts imports @octabyte-io/paperstack-plugin-dev/ui-build',
      'src/index.ts imports semver, which PaperStack doesn’t supply',
    ]);
  });
});
