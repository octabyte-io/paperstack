import { readdirSync, readFileSync } from 'node:fs';

import { checkManifest, paperstackFit } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { Ajv } from 'ajv';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import wordCount from './index.js';

const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8')) as unknown;

const manifestFile = new URL('../manifest.json', import.meta.url);
const manifest = readJson(manifestFile) as { $schema: string; paperstack: string };

describe("Word count's manifest", () => {
  it("points its $schema at the SDK's local copy of the manifest schema, and passes it", () => {
    expect(manifest.$schema).toBe(
      './node_modules/@octabyte-io/paperstack-plugin-sdk/manifest.schema.json',
    );
    const schema = readJson(new URL(manifest.$schema, manifestFile)) as object;

    expect(new Ajv({ strict: true }).validate(schema, manifest)).toBe(true);
  });

  it('asks only for documents:read, and hears no events', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        name: 'word-count',
        displayName: 'Word count',
        scopes: ['documents:read'],
        events: [],
      },
    });
  });

  it('adds one document page section from its UI file, and no button or menu item', () => {
    const checked = checkManifest(manifest);

    expect(checked).toMatchObject({
      ok: true,
      manifest: { ui: { file: 'dist/ui.js', sections: [{ key: 'count', title: 'Word count' }] } },
    });
    const ui = checked.ok ? checked.manifest.ui : undefined;
    expect([...(ui?.toolbar ?? []), ...(ui?.actions ?? [])]).toEqual([]);
  });

  it('has no server work: no jobs, commands, settings, calls or plugin data', () => {
    expect(manifest).not.toHaveProperty('jobs');
    expect(manifest).not.toHaveProperty('commands');
    expect(manifest).not.toHaveProperty('settings');
    expect(manifest).not.toHaveProperty('calls');
    expect(wordCount).toEqual({});
  });

  it('fits the PaperStack it sits in', () => {
    const { version } = readJson(new URL('../../../package.json', import.meta.url)) as {
      version: string;
    };

    expect(paperstackFit(manifest.paperstack, version)).toEqual({ fits: true });
  });
});

describe('Word count stands alone', () => {
  it('depends on nothing from the repo but the plugin SDK, the dev package that builds it and the repo’s tooling', () => {
    const pkg = readJson(new URL('../package.json', import.meta.url)) as Record<
      string,
      Record<string, string> | undefined
    >;
    const workspaceDependencies = ['dependencies', 'peerDependencies', 'devDependencies'].flatMap(
      (field) =>
        Object.entries(pkg[field] ?? {})
          .filter(([, version]) => version.startsWith('workspace:'))
          .map(([name]) => name),
    );

    expect(new Set(workspaceDependencies)).toEqual(
      new Set([
        '@octabyte-io/paperstack-plugin-sdk',
        '@octabyte-io/paperstack-plugin-dev',
        '@paperstack/config',
      ]),
    );
    expect(pkg['dependencies']).toBeUndefined();
  });

  it('imports only the SDK, React and its own files in its code, which PaperStack supplies', () => {
    const src = new URL('./', import.meta.url);
    const code = readdirSync(src).filter(
      (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file),
    );
    const imports = code.flatMap((file) =>
      ts
        .preProcessFile(readFileSync(new URL(file, src), 'utf8'), true, true)
        .importedFiles.map(({ fileName }) => fileName),
    );

    expect(
      imports.filter(
        (specifier) =>
          !specifier.startsWith('./') &&
          ![
            'react',
            '@octabyte-io/paperstack-plugin-sdk',
            '@octabyte-io/paperstack-plugin-sdk/ui',
          ].includes(specifier),
      ),
    ).toEqual([]);
  });
});
