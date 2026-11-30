import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  builtPluginProblems,
  refusePrivatePackages,
  refuseUnlicensedPackages,
} from './scaffold-check.ts';
import { releaseSteps } from './release-workflow.ts';
import { runChecked } from './smoke-compose.ts';

describe('refusePrivatePackages', () => {
  it('lets packed packages through that name only public packages', () => {
    expect(() => {
      refusePrivatePackages([
        {
          name: '@octabyte-io/paperstack-plugin-sdk',
          dependencies: { '@octabyte-io/paperstack-api-client': '0.2.0', zod: '4.6.7' },
          devDependencies: { '@paperstack/config': 'workspace:*' },
        },
        { name: 'create-paperstack-plugin' },
      ]);
    }).not.toThrow();
  });

  it('fails naming the packed package and every private package it names', () => {
    expect(() => {
      refusePrivatePackages([
        { name: '@octabyte-io/paperstack-api-client' },
        {
          name: '@octabyte-io/paperstack-plugin-dev',
          dependencies: { '@paperstack/limits': '0.2.0' },
          peerDependencies: { '@paperstack/plugin-data': '0.2.0' },
        },
        {
          name: 'create-paperstack-plugin',
          optionalDependencies: { '@paperstack/storage': '0.2.0' },
        },
      ]);
    }).toThrow(
      'Packed public packages name private @paperstack packages, which nobody outside the repo can install:\n' +
        '@octabyte-io/paperstack-plugin-dev names @paperstack/limits, @paperstack/plugin-data\n' +
        'create-paperstack-plugin names @paperstack/storage',
    );
  });
});

describe('builtPluginProblems', () => {
  let folder = '';

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  /** A built plugin folder holding `files`, by path inside it. */
  async function builtFolder(files: Record<string, string>): Promise<string> {
    folder = await mkdtemp(join(tmpdir(), 'scaffold-check-test-'));
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(folder, path)), { recursive: true });
      await writeFile(join(folder, path), text);
    }
    return folder;
  }

  const trimmed = JSON.stringify({
    name: 'my-plugin',
    version: '0.1.0',
    type: 'module',
    main: 'dist/index.js',
  });
  const manifest = JSON.stringify({ name: 'my-plugin', version: '0.1.0' });
  const bundle = "import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';\n";

  it('finds nothing wrong with the trimmed package.json, the manifest and the bundle that imports the SDK', async () => {
    const built = await builtFolder({
      'package.json': trimmed,
      'manifest.json': manifest,
      'dist/index.js': bundle,
    });

    expect(await builtPluginProblems(built, 'my-plugin')).toEqual([]);
  });

  it('names each missing file', async () => {
    const built = await builtFolder({ 'package.json': trimmed });

    expect(await builtPluginProblems(built, 'my-plugin')).toEqual([
      'manifest.json is missing',
      'dist/index.js is missing',
    ]);
  });

  it('refuses a package.json that is not the trimmed one', async () => {
    const built = await builtFolder({
      'package.json': JSON.stringify({
        name: 'my-plugin',
        version: '0.1.0',
        type: 'module',
        main: 'dist/index.js',
        dependencies: { zod: '4.6.7' },
      }),
      'manifest.json': manifest,
      'dist/index.js': bundle,
    });

    expect(await builtPluginProblems(built, 'my-plugin')).toEqual([
      'package.json is not the trimmed one: {"name":"my-plugin","version":"0.1.0","type":"module","main":"dist/index.js","dependencies":{"zod":"4.6.7"}}',
    ]);
  });

  it('refuses a manifest of another plugin', async () => {
    const built = await builtFolder({
      'package.json': trimmed,
      'manifest.json': JSON.stringify({ name: 'other' }),
      'dist/index.js': bundle,
    });

    expect(await builtPluginProblems(built, 'my-plugin')).toEqual([
      'manifest.json names the plugin "other", not "my-plugin"',
    ]);
  });

  it('refuses a folder carrying the SDK: a node_modules, or a bundle with the SDK inlined', async () => {
    const built = await builtFolder({
      'package.json': trimmed,
      'manifest.json': manifest,
      'dist/index.js': 'function definePlugin(plugin) { return plugin; }\n',
      'node_modules/@octabyte-io/paperstack-plugin-sdk/package.json': '{}',
    });

    expect(await builtPluginProblems(built, 'my-plugin')).toEqual([
      'the folder holds node_modules/',
      'dist/index.js does not import @octabyte-io/paperstack-plugin-sdk, so the SDK was bundled in',
    ]);
  });
});

describe('the release workflow', () => {
  const steps = releaseSteps().order;

  it('runs the scaffold check after the smoke test and before anything is pushed or published', () => {
    const check = steps.indexOf('Scaffold check');

    expect(check).toBeGreaterThan(steps.indexOf('Smoke test'));
    expect(steps.indexOf('Smoke test')).toBeGreaterThan(-1);
    for (const later of [
      'Log in to GHCR',
      'Push api image',
      'Push web image',
      'Publish the public packages to npm',
    ]) {
      expect(steps.indexOf(later)).toBeGreaterThan(check);
    }
  });
});

describe('refuseUnlicensedPackages', () => {
  let folder = '';

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  /** Packs `files` (by path inside the package) as npm does, into `<name>.tgz` in the test folder. */
  async function tarball(name: string, files: Record<string, string>): Promise<string> {
    const source = join(folder, name);
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(source, 'package', path)), { recursive: true });
      await writeFile(join(source, 'package', path), text);
    }
    const packed = join(folder, `${name}.tgz`);
    await runChecked('tar', ['-czf', packed, '-C', source, 'package'], { cwd: folder });
    return packed;
  }

  const packageJson = (name: string, license?: string) =>
    JSON.stringify({ name, version: '0.2.0', ...(license === undefined ? {} : { license }) });

  it('lets packed packages through that hold LICENSE and say "license": "Apache-2.0"', async () => {
    folder = await mkdtemp(join(tmpdir(), 'scaffold-check-test-'));
    const packs = [
      {
        tarball: await tarball('sdk', {
          'package.json': packageJson('@octabyte-io/paperstack-plugin-sdk', 'Apache-2.0'),
          LICENSE: 'Copyright 2026 OctaByte\n\nApache License',
          'dist/index.js': '',
        }),
        manifest: { name: '@octabyte-io/paperstack-plugin-sdk' },
      },
    ];

    await expect(refuseUnlicensedPackages(packs)).resolves.toBeUndefined();
  });

  it('fails naming each packed package that lacks LICENSE or names the wrong license', async () => {
    folder = await mkdtemp(join(tmpdir(), 'scaffold-check-test-'));
    const packs = [
      {
        tarball: await tarball('client', {
          'package.json': packageJson('@octabyte-io/paperstack-api-client', 'Apache-2.0'),
          'LICENSE-template': 'MIT No Attribution',
        }),
        manifest: { name: '@octabyte-io/paperstack-api-client' },
      },
      {
        tarball: await tarball('dev', {
          'package.json': packageJson('@octabyte-io/paperstack-plugin-dev', 'MIT'),
          LICENSE: 'Copyright 2026 OctaByte\n\nApache License',
        }),
        manifest: { name: '@octabyte-io/paperstack-plugin-dev' },
      },
      {
        tarball: await tarball('scaffold', {
          'package.json': packageJson('create-paperstack-plugin'),
        }),
        manifest: { name: 'create-paperstack-plugin' },
      },
    ];

    await expect(refuseUnlicensedPackages(packs)).rejects.toThrow(
      'Packed public packages lack their license:\n' +
        '@octabyte-io/paperstack-api-client: the tarball holds no LICENSE\n' +
        '@octabyte-io/paperstack-plugin-dev: package.json says "license": "MIT"; it should be "Apache-2.0"\n' +
        'create-paperstack-plugin: the tarball holds no LICENSE\n' +
        'create-paperstack-plugin: package.json has no "license"; it should be "Apache-2.0"',
    );
  });
});
