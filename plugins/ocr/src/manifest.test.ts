import { readFileSync } from 'node:fs';

import { checkManifest, paperstackFit } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';

import { slow, startOcr, statusOf } from '../testing/ocr.js';
import ocr from './index.js';
import { providerIds } from './ocr-provider.js';

const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8')) as unknown;

const manifestFile = new URL('../manifest.json', import.meta.url);
const manifest = readJson(manifestFile) as {
  $schema: string;
  version: string;
  paperstack: string;
  settings: { key: string; options: { value: string; label: string }[] }[];
  commands: object[];
};

/** The options of the manifest's setting `key`. */
const optionsOf = (key: string) =>
  manifest.settings.find((setting) => setting.key === key)?.options ?? [];

const { version: paperstackVersion } = readJson(
  new URL('../../../package.json', import.meta.url),
) as {
  version: string;
};

describe("OCR's manifest", () => {
  it("points its $schema at the SDK's local copy of the manifest schema, and passes it", () => {
    expect(manifest.$schema).toBe(
      './node_modules/@octabyte-io/paperstack-plugin-sdk/manifest.schema.json',
    );
    const schema = readJson(new URL(manifest.$schema, manifestFile)) as object;

    expect(new Ajv({ strict: true }).validate(schema, manifest)).toBe(true);
  });

  it('passes the manifest check PaperStack reads it with, asking only for documents:write', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        name: 'ocr',
        displayName: 'OCR',
        scopes: ['documents:write'],
        events: ['document.created', 'version.created', 'document.deleted'],
        jobs: [
          { key: 'read-text', label: 'Read text' },
          { key: 'read-documents', label: 'Read documents' },
        ],
      },
    });
  });

  it('has its two catch-up commands, both starting "Read documents", and only "Read again" asks first', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        commands: [
          {
            key: 'read-not-read',
            label: 'Read documents not read yet',
            job: 'read-documents',
            input: { set: 'not_read' },
          },
          {
            key: 'read-again',
            label: 'Read again in the current languages',
            job: 'read-documents',
            input: { set: 'other_languages' },
            confirm:
              'This reads every document again in the current languages. Reading in more languages is slower, and a large library can take hours. Documents stay searchable while this runs.',
          },
        ],
      },
    });
    expect(manifest.commands[0]).not.toHaveProperty('confirm');
  });

  it('has its "Read with OCR" list action, starting "Read documents" for those who may press "Run OCR", never asking first', () => {
    const checked = checkManifest(manifest);

    expect(checked).toMatchObject({
      ok: true,
      manifest: {
        ui: {
          listActions: [
            {
              key: 'read-with-ocr',
              label: 'Read with OCR',
              icon: 'scan-text',
              job: 'read-documents',
              needs: 'documents.edit',
            },
          ],
        },
      },
    });
    expect(checked.ok && checked.manifest.ui?.listActions?.[0]?.confirm).toBeFalsy();
  });

  it('handles exactly the events it lists, and has code for each of its jobs', () => {
    expect(Object.keys(ocr.events)).toEqual([
      'document.created',
      'version.created',
      'document.deleted',
    ]);
    expect(Object.keys(ocr.jobs)).toEqual(['read-text', 'read-documents']);
  });

  it('has Provider, Languages then Auto OCR, each with a default, so OCR never needs settings', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        settings: [
          {
            key: 'provider',
            type: 'select',
            label: 'Provider',
            help: 'Which reader turns your scans into words. Tesseract runs on this server, so your files never leave it.',
            required: true,
            default: 'tesseract',
            options: [{ value: 'tesseract', label: 'Tesseract' }],
          },
          {
            key: 'languages',
            type: 'multi_select',
            label: 'Languages',
            help: 'The languages your documents are written in. Tick only the ones you need: each extra language makes reading slower and can make it less accurate.',
            required: true,
            max: 3,
            default: ['eng'],
          },
          {
            key: 'autoOcr',
            type: 'toggle',
            label: 'Auto OCR',
            help: 'Read every new document and new version as soon as it arrives. When off, a file is read only when someone asks for it.',
            default: true,
          },
        ],
      },
    });
  });

  it('offers as providers exactly the ones its code knows', () => {
    expect(optionsOf('provider').map(({ value }) => value)).toEqual(providerIds);
  });

  it('lists every Tesseract language by its plain name, A to Z, by its Tesseract code', () => {
    const languages = optionsOf('languages');
    const labels = languages.map(({ label }) => label);

    expect(labels).toEqual(labels.toSorted());
    expect(languages).toEqual(
      expect.arrayContaining([
        { value: 'eng', label: 'English' },
        { value: 'deu', label: 'German' },
        { value: 'frk', label: 'German (Fraktur)' },
        { value: 'fra', label: 'French' },
        { value: 'spa', label: 'Spanish' },
        { value: 'ita', label: 'Italian' },
        { value: 'pol', label: 'Polish' },
        { value: 'chi_sim', label: 'Chinese (Simplified)' },
      ]),
    );
    expect(languages.length).toBeGreaterThan(100);
  });

  it('leaves out the script groups and the files that are not languages', () => {
    const codes = optionsOf('languages').map(({ value }) => value);

    expect(codes).not.toContain('osd');
    expect(codes).not.toContain('equ');
    expect(codes.filter((code) => !/^[a-z]{3}(_[a-z]+)*$/.test(code))).toEqual([]);
  });

  it('has its read call "OCR status", which its "OCR" section in the details names, its change call "Run OCR", and its settings read call "Languages on this server", which its settings section names, all with code', () => {
    expect(checkManifest(manifest)).toMatchObject({
      ok: true,
      manifest: {
        calls: [
          { key: 'status', label: 'OCR status', kind: 'read', needs: 'documents.view' },
          { key: 'run-ocr', label: 'Run OCR', kind: 'change', needs: 'documents.edit' },
          { key: 'languages', label: 'Languages on this server', kind: 'read', where: 'settings' },
        ],
        ui: {
          file: 'dist/ui.js',
          sections: [{ key: 'ocr', title: 'OCR', call: 'status' }],
          settingsSections: [
            { key: 'languages', title: 'Languages on this server', call: 'languages' },
          ],
        },
      },
    });
    expect(Object.keys(ocr.calls)).toEqual(['status', 'run-ocr', 'languages']);
  });

  it(
    'answers its section’s call only while it is on, so turning it off removes the section',
    slow,
    async () => {
      await using ps = await startOcr();
      const file = new File(['Shopping list'], 'Notes.txt', { type: 'text/plain' });
      const { id } = await ps.person.documents.upload({ body: { file } });
      expect(await statusOf(ps, id)).toMatchObject({ status: 'skipped' });

      await ps.plugin.disable();

      await expect(statusOf(ps, id)).rejects.toMatchObject({ status: 409, code: 'plugin_off' });
    },
  );

  it('is versioned with PaperStack, and fits only the PaperStack it ships in', () => {
    expect(manifest.version).toBe(paperstackVersion);
    expect(manifest.paperstack).toBe(paperstackVersion);
    expect(paperstackFit(manifest.paperstack, paperstackVersion)).toEqual({ fits: true });
  });

  it('carries the same version in its package.json', () => {
    const pkg = readJson(new URL('../package.json', import.meta.url)) as { version: string };

    expect(pkg.version).toBe(paperstackVersion);
  });
});
