// AI is built on the public plugin SDK alone, like any plugin: its code may import only what
// PaperStack supplies (the SDK, and drizzle-orm, which plugin data is written with), Node's own
// modules and its own files, so it talks to an AI provider with plain `fetch` and no vendor SDK,
// and it depends on no other package of the repo but the dev package that builds it. Its tests may also use the repo's tooling, the
// shared sample files above all, as they never ship.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const sdk = '@octabyte-io/paperstack-plugin-sdk';

const isSdk = (specifier: string) => specifier === sdk || specifier.startsWith(`${sdk}/`);

/** The packages PaperStack supplies a plugin's imports of, entries such as `/data` included. */
const supplied = [sdk, 'drizzle-orm'];

const isSupplied = (specifier: string) =>
  supplied.some((name) => specifier === name || specifier.startsWith(`${name}/`));

/** Tooling only: the repo's shared lint, test and TypeScript settings and its sample files. */
const repoTooling = '@paperstack/config';

const isRepoTooling = (specifier: string) =>
  specifier === repoTooling || specifier.startsWith(`${repoTooling}/`);

/** The `paperstack` command's package: a dev dependency of every plugin project, which builds it. */
const devPackage = '@octabyte-io/paperstack-plugin-dev';

const isDevPackage = (specifier: string) =>
  specifier === devPackage || specifier.startsWith(`${devPackage}/`);

const runtimeFields = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;

/** Whether `specifier` names a package of this repo (its own scopes) other than the SDK. */
const isOtherRepoPackage = (specifier: string) =>
  /^@(paperstack|octabyte-io)\//.test(specifier) && !isSdk(specifier);

/** Every `.ts` file under `folder`, as paths. */
function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => join(folder, file));
}

/**
 * What ties the plugin in `folder` to the repo, one line each: a runtime dependency other than the
 * SDK, a workspace dev dependency other than the SDK, the dev package and the repo's tooling, an import in `src` of a
 * file outside the plugin's folder, of another repo package (the tooling and the dev package allowed in tests only), or
 * (in plugin code) of anything but the SDK, Node's own modules and its own files.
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
      } else if (
        isOtherRepoPackage(specifier) &&
        !(isTest && (isRepoTooling(specifier) || isDevPackage(specifier)))
      ) {
        ties.push(`${shown} imports ${specifier}`);
      } else if (!isTest && !isSupplied(specifier) && !specifier.startsWith('node:')) {
        ties.push(`${shown} imports ${specifier}, which PaperStack doesn’t supply`);
      }
    }
  }
  return ties;
}

const pluginFolder = fileURLToPath(new URL('..', import.meta.url));

describe('AI stands alone', () => {
  it('depends on and imports nothing from the repo but the plugin SDK', () => {
    expect(repoTiesOf(pluginFolder)).toEqual([]);
  });

  it('names each tie to the repo', () => {
    const folder = mkdtempSync(join(tmpdir(), 'ai-ties-'));
    mkdirSync(join(folder, 'src'));
    writeFileSync(
      join(folder, 'package.json'),
      JSON.stringify({
        dependencies: { semver: '7.7.3' },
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
        "import { spawn } from 'node:child_process';",
        "import { own } from './own.js';",
        "import { clock } from '../../../apps/api/src/clock/clock.js';",
        "import { realPdf } from '@paperstack/config/test-files';",
        `import { pluginUIBuild } from '${devPackage}/ui-build';`,
        "import sharp from 'sharp';",
      ].join('\n'),
    );
    writeFileSync(
      join(folder, 'src/index.test.ts'),
      [
        "import { realPdf } from '@paperstack/config/test-files';",
        "import { PaperStack } from '@octabyte-io/paperstack-api-client';",
        `import { sharedObjectName } from '${devPackage}/ui-build';`,
      ].join('\n'),
    );

    expect(repoTiesOf(folder)).toEqual([
      'package.json dependencies has semver',
      'package.json devDependencies has @paperstack/ui',
      'src/index.test.ts imports @octabyte-io/paperstack-api-client',
      'src/index.ts imports ../../../apps/api/src/clock/clock.js, outside the plugin',
      'src/index.ts imports @paperstack/config/test-files',
      'src/index.ts imports @octabyte-io/paperstack-plugin-dev/ui-build',
      'src/index.ts imports sharp, which PaperStack doesn’t supply',
    ]);
  });
});
