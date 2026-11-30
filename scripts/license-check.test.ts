import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { licenseProblems } from './license-check.ts';

const canonical = (name: string) =>
  readFileSync(new URL(`license-texts/${name}.txt`, import.meta.url), 'utf8');

// The texts each part must carry, filled in as the license rule table says.
const fsl = canonical('FSL-1.1-ALv2').replace(
  'Copyright ${year} ${licensor name}',
  'Copyright 2026 OctaByte',
);
const apache = `Copyright 2026 OctaByte\n${canonical('Apache-2.0')}`;
const mit0 = canonical('MIT-0').replace(
  'Copyright <year> <copyright holders>',
  'Copyright 2026 OctaByte',
);
const labelledDockerfile = [
  'FROM node:24-alpine AS build',
  'RUN echo build',
  'FROM node:24-alpine AS runtime',
  'LABEL org.opencontainers.image.licenses="FSL-1.1-ALv2"',
  'CMD ["node", "dist/main.js"]',
  '',
].join('\n');

let folder: string;

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function write(path: string, text: string): void {
  mkdirSync(join(folder, path, '..'), { recursive: true });
  writeFileSync(join(folder, path), text);
}

function remove(path: string): void {
  rmSync(join(folder, path));
}

function writePackage(path: string, fields: Record<string, unknown>): void {
  write(`${path}/package.json`, `${JSON.stringify(fields, null, 2)}\n`);
}

/** A small workspace laid out as the license rule table says. */
function correctLayout(): void {
  folder = mkdtempSync(join(tmpdir(), 'paperstack-license-'));
  write(
    'pnpm-workspace.yaml',
    "packages:\n  - apps/*\n  - 'packages/*'\n  - plugins/*\nallowBuilds:\n  esbuild: false\n",
  );
  writePackage('.', { name: 'paperstack', private: true, license: 'FSL-1.1-ALv2' });
  write('LICENSE', fsl);
  writePackage('apps/api', { name: '@paperstack/api', private: true, license: 'FSL-1.1-ALv2' });
  write('apps/api/Dockerfile', labelledDockerfile);
  write('apps/api/built-in-plugins.json', '["ai"]\n');
  writePackage('apps/web', { name: '@paperstack/web', private: true, license: 'FSL-1.1-ALv2' });
  write('apps/web/Dockerfile', labelledDockerfile);
  writePackage('packages/limits', {
    name: '@paperstack/limits',
    private: true,
    license: 'FSL-1.1-ALv2',
  });
  writePackage('packages/plugin-sdk', {
    name: '@octabyte-io/paperstack-plugin-sdk',
    license: 'Apache-2.0',
  });
  write('packages/plugin-sdk/LICENSE', apache);
  write('packages/plugin-sdk/README.md', '# Plugin SDK\n\nLicensed under Apache-2.0\n');
  writePackage('packages/create-paperstack-plugin', {
    name: 'create-paperstack-plugin',
    license: 'Apache-2.0',
  });
  write('packages/create-paperstack-plugin/LICENSE', apache);
  write(
    'packages/create-paperstack-plugin/README.md',
    '# create-paperstack-plugin\n\nThe template files are MIT-0.\n\nLicensed under Apache-2.0\n',
  );
  write('packages/create-paperstack-plugin/LICENSE-template', mit0);
  writePackage('packages/create-paperstack-plugin/template', {
    name: '{{name}}',
    private: true,
    license: 'UNLICENSED',
  });
  writePackage('plugins/ai', {
    name: '@paperstack/plugin-ai',
    private: true,
    license: 'FSL-1.1-ALv2',
  });
  write('plugins/ai/manifest.json', '{ "name": "ai" }\n');
  write('plugins/ai/LICENSE', fsl);
  writePackage('plugins/hello', {
    name: '@paperstack/plugin-hello',
    private: true,
    license: 'MIT-0',
  });
  write('plugins/hello/manifest.json', '{ "name": "hello" }\n');
  write('plugins/hello/LICENSE', mit0);
}

describe('licenseProblems', () => {
  it('finds nothing wrong in a workspace laid out as the license rule table says', () => {
    correctLayout();
    expect(licenseProblems(folder)).toEqual([]);
  });

  it('names the package and the expected value for a missing or wrong license field', () => {
    correctLayout();
    writePackage('packages/limits', { name: '@paperstack/limits', private: true });
    writePackage('plugins/hello', {
      name: '@paperstack/plugin-hello',
      private: true,
      license: 'MIT',
    });
    expect(licenseProblems(folder)).toEqual([
      '@paperstack/limits (packages/limits): package.json has no "license"; expected "FSL-1.1-ALv2"',
      '@paperstack/plugin-hello (plugins/hello): package.json has "license": "MIT"; expected "MIT-0"',
    ]);
  });

  it('names the package and the license it needs when its LICENSE is missing', () => {
    correctLayout();
    remove('packages/plugin-sdk/LICENSE');
    remove('LICENSE');
    expect(licenseProblems(folder)).toEqual([
      'paperstack (the repository root): LICENSE is missing; expected the FSL-1.1-ALv2 text',
      '@octabyte-io/paperstack-plugin-sdk (packages/plugin-sdk): LICENSE is missing; expected the Apache-2.0 text',
    ]);
  });

  it('names the line and the expected copyright line when the year or the licensor changed', () => {
    correctLayout();
    write('LICENSE', fsl.replace('Copyright 2026 OctaByte', 'Copyright 2027 OctaByte'));
    write('plugins/ai/LICENSE', fsl.replace('Copyright 2026 OctaByte', 'Copyright 2026 Acme'));
    write('packages/plugin-sdk/LICENSE', apache.replace('2026', '2025'));
    expect(licenseProblems(folder)).toEqual([
      'paperstack (the repository root): LICENSE line 9 is "Copyright 2027 OctaByte"; expected "Copyright 2026 OctaByte" (the FSL-1.1-ALv2 text)',
      '@octabyte-io/paperstack-plugin-sdk (packages/plugin-sdk): LICENSE line 1 is "Copyright 2025 OctaByte"; expected "Copyright 2026 OctaByte" (the Apache-2.0 text)',
      '@paperstack/plugin-ai (plugins/ai): LICENSE line 9 is "Copyright 2026 Acme"; expected "Copyright 2026 OctaByte" (the FSL-1.1-ALv2 text)',
    ]);
  });

  it('names a LICENSE text cut short', () => {
    correctLayout();
    write('plugins/hello/LICENSE', mit0.split('\n').slice(0, 4).join('\n'));
    expect(licenseProblems(folder)).toEqual([
      '@paperstack/plugin-hello (plugins/hello): LICENSE ends after line 4; expected line 5 "Permission is hereby granted, free of charge, to any person obtaining a copy of this" (the MIT-0 text)',
    ]);
  });

  it('refuses a license file in a private core package or inside the scaffold template', () => {
    correctLayout();
    write('packages/limits/LICENSE', fsl);
    write('packages/create-paperstack-plugin/template/LICENSE.md', mit0);
    expect(licenseProblems(folder)).toEqual([
      'create-paperstack-plugin template (packages/create-paperstack-plugin/template): has LICENSE.md; expected no license file (the template files are MIT-0 through LICENSE-template)',
      '@paperstack/limits (packages/limits): has LICENSE; expected no license file (the root LICENSE covers it)',
    ]);
  });

  it('names the scaffold when LICENSE-template is missing', () => {
    correctLayout();
    remove('packages/create-paperstack-plugin/LICENSE-template');
    expect(licenseProblems(folder)).toEqual([
      'create-paperstack-plugin (packages/create-paperstack-plugin): LICENSE-template is missing; expected the MIT-0 text next to template/',
    ]);
  });

  it('names the template when its package.json does not say UNLICENSED', () => {
    correctLayout();
    writePackage('packages/create-paperstack-plugin/template', {
      name: '{{name}}',
      license: 'MIT',
    });
    expect(licenseProblems(folder)).toEqual([
      'create-paperstack-plugin template (packages/create-paperstack-plugin/template): package.json has "license": "MIT"; expected "UNLICENSED"',
    ]);
  });

  it('names an image build whose final stage has no OCI license label', () => {
    correctLayout();
    write(
      'apps/web/Dockerfile',
      'FROM node:24-alpine AS build\nLABEL org.opencontainers.image.licenses="FSL-1.1-ALv2"\nFROM node:24-alpine\nCMD ["node"]\n',
    );
    expect(licenseProblems(folder)).toEqual([
      '@paperstack/web (apps/web): Dockerfile\'s final stage has no OCI license label; expected LABEL org.opencontainers.image.licenses="FSL-1.1-ALv2"',
    ]);
  });

  it("names a public package whose README doesn't end with its license", () => {
    correctLayout();
    write('packages/plugin-sdk/README.md', '# Plugin SDK\n\nLicensed under Apache-2.0\n\nMore.\n');
    expect(licenseProblems(folder)).toEqual([
      '@octabyte-io/paperstack-plugin-sdk (packages/plugin-sdk): README.md does not end with "Licensed under Apache-2.0"',
    ]);
  });

  it('places a new public package, plugin and private package by rule', () => {
    correctLayout();
    writePackage('packages/new-client', { name: '@octabyte-io/new-client', license: 'MIT' });
    writePackage('plugins/translate', { name: '@paperstack/plugin-translate', private: true });
    write('plugins/translate/manifest.json', '{ "name": "translate" }\n');
    writePackage('packages/new-rule', { name: '@paperstack/new-rule', private: true });
    expect(licenseProblems(folder)).toEqual([
      '@octabyte-io/new-client (packages/new-client): package.json has "license": "MIT"; expected "Apache-2.0"',
      '@octabyte-io/new-client (packages/new-client): LICENSE is missing; expected the Apache-2.0 text',
      '@octabyte-io/new-client (packages/new-client): README.md does not end with "Licensed under Apache-2.0"',
      '@paperstack/new-rule (packages/new-rule): package.json has no "license"; expected "FSL-1.1-ALv2"',
      '@paperstack/plugin-translate (plugins/translate): package.json has no "license"; expected "MIT-0"',
      '@paperstack/plugin-translate (plugins/translate): LICENSE is missing; expected the MIT-0 text',
    ]);
  });

  it('places a plugin on the built-in plugins list as official', () => {
    correctLayout();
    write('apps/api/built-in-plugins.json', '["ai", "hello"]\n');
    expect(licenseProblems(folder)).toEqual([
      '@paperstack/plugin-hello (plugins/hello): package.json has "license": "MIT-0"; expected "FSL-1.1-ALv2"',
      '@paperstack/plugin-hello (plugins/hello): LICENSE line 1 is "MIT No Attribution"; expected "# Functional Source License, Version 1.1, ALv2 Future License" (the FSL-1.1-ALv2 text)',
    ]);
  });
});

describe('pnpm license:check', () => {
  const command = fileURLToPath(new URL('license-check.ts', import.meta.url));
  const run = () => spawnSync(process.execPath, [command], { cwd: folder, encoding: 'utf8' });

  it('prints each problem and exits non-zero', () => {
    correctLayout();
    remove('plugins/hello/LICENSE');
    const result = run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      '@paperstack/plugin-hello (plugins/hello): LICENSE is missing; expected the MIT-0 text',
    );
  });

  it('exits zero on a correct layout', () => {
    correctLayout();
    const result = run();
    expect(result.status).toBe(0);
  });
});
