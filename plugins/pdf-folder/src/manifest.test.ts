import { readdirSync, readFileSync } from 'node:fs';

import { checkManifest, paperstackFit } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { Ajv } from 'ajv';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import pdfFolder from './index.js';

const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8')) as unknown;

const manifestFile = new URL('../manifest.json', import.meta.url);
const manifest = readJson(manifestFile) as { $schema: string; paperstack: string };

describe("File PDFs into a folder's manifest", () => {
  it("points its $schema at the SDK's local copy of the manifest schema, and passes it", () => {
    expect(manifest.$schema).toBe(
      './node_modules/@octabyte-io/paperstack-plugin-sdk/manifest.schema.json',
    );
    const schema = readJson(new URL(manifest.$schema, manifestFile)) as object;

    expect(new Ajv({ strict: true }).validate(schema, manifest)).toBe(true);
  });

  it('needs Auto-tag 1.0.0 or later, asks for documents:write and folders:write, and hears document.tagged', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        name: 'pdf-folder',
        displayName: 'File PDFs into a folder',
        requires: { 'auto-tag': '>=1.0.0' },
        scopes: ['documents:write', 'folders:write'],
        events: ['document.tagged'],
      },
    });
  });

  it('lists its two settings, the tag "PDF" and the folder "PDFs" by default', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        settings: [
          { key: 'tagName', type: 'text', label: 'Tag', default: 'PDF' },
          { key: 'folderName', type: 'text', label: 'Folder', default: 'PDFs' },
        ],
      },
    });
  });

  it('handles exactly the events it lists', () => {
    expect(Object.keys(pdfFolder.events ?? {})).toEqual(['document.tagged']);
  });

  it('fits the PaperStack it sits in', () => {
    const { version } = readJson(new URL('../../../package.json', import.meta.url)) as {
      version: string;
    };

    expect(paperstackFit(manifest.paperstack, version)).toEqual({ fits: true });
  });
});

describe('File PDFs into a folder stands alone', () => {
  it('depends on nothing from the repo but the plugin SDK and the repo’s tooling', () => {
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
      new Set(['@octabyte-io/paperstack-plugin-sdk', '@paperstack/config']),
    );
    expect(pkg['dependencies']).toBeUndefined();
  });

  it('imports only the SDK, Node’s own modules and its own files in its code', () => {
    const src = new URL('./', import.meta.url);
    const code = readdirSync(src).filter(
      (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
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
          !specifier.startsWith('node:') &&
          specifier !== '@octabyte-io/paperstack-plugin-sdk',
      ),
    ).toEqual([]);
  });
});
