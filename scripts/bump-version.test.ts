import { existsSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  builtInPluginFolders,
  setBuiltInNeeds,
  setImageVersions,
  setPackageVersion,
  setPaperstackRange,
} from './bump-version.ts';

describe('builtInPluginFolders', () => {
  it('are the folders of the plugins on the api’s list of built-in plugins, each with a manifest', () => {
    expect(builtInPluginFolders).toEqual(['plugins/ai', 'plugins/ocr']);
    for (const folder of builtInPluginFolders) {
      expect(existsSync(new URL(`../${folder}/manifest.json`, import.meta.url))).toBe(true);
    }
  });
});

describe('setPackageVersion', () => {
  it('changes only the top-level version and keeps the formatting', () => {
    const before = [
      '{',
      '  "name": "@paperstack/api",',
      '  "version": "0.0.0",',
      '  "dependencies": {',
      '    "version": "1.0.0"',
      '  }',
      '}',
      '',
    ].join('\n');
    expect(setPackageVersion(before, '0.1.0')).toBe(before.replace('"0.0.0"', '"0.1.0"'));
  });

  it('refuses a package.json without a version', () => {
    expect(() => setPackageVersion('{\n  "name": "x"\n}\n', '0.1.0')).toThrow('no "version"');
  });
});

describe('setPaperstackRange', () => {
  it("changes only an official plugin manifest's top-level paperstack range", () => {
    const before = [
      '{',
      '  "name": "ocr",',
      '  "version": "0.1.0",',
      '  "paperstack": "0.1.0",',
      '  "requires": {',
      '    "paperstack": "0.1.0"',
      '  }',
      '}',
      '',
    ].join('\n');
    expect(setPaperstackRange(before, '0.2.0')).toBe(
      before.replace('  "paperstack": "0.1.0"', '  "paperstack": "0.2.0"'),
    );
  });

  it('refuses a manifest without a paperstack range', () => {
    expect(() => setPaperstackRange('{\n  "name": "ocr"\n}\n', '0.2.0')).toThrow('no "paperstack"');
  });
});

describe('setBuiltInNeeds', () => {
  it('needs each built-in plugin named in `requires` at the version or later, leaving the rest alone', () => {
    const before = [
      '{',
      '  "name": "ai",',
      '  "paperstack": "0.1.0",',
      '  "requires": { "ocr": ">=0.1.0", "auto-tag": ">=1.0.0" },',
      '  "scopes": []',
      '}',
      '',
    ].join('\n');
    expect(setBuiltInNeeds(before, '0.2.0', ['ai', 'ocr'])).toBe(
      before.replace('"ocr": ">=0.1.0"', '"ocr": ">=0.2.0"'),
    );
  });

  it('leaves a manifest that needs nothing as it is', () => {
    const manifest = '{\n  "name": "ocr",\n  "paperstack": "0.1.0"\n}\n';
    expect(setBuiltInNeeds(manifest, '0.2.0', ['ai', 'ocr'])).toBe(manifest);
  });
});

describe('setImageVersions', () => {
  const compose = [
    'services:',
    '  postgres:',
    '    image: postgres:18-alpine',
    '  api:',
    '    image: ghcr.io/octabyte-io/paperstack-api:0.0.0',
    '  web:',
    '    image: ghcr.io/octabyte-io/paperstack-web:0.0.0',
    '',
  ].join('\n');

  it('pins both PaperStack images to the version and leaves other images alone', () => {
    expect(setImageVersions(compose, '1.2.3')).toBe(
      [
        'services:',
        '  postgres:',
        '    image: postgres:18-alpine',
        '  api:',
        '    image: ghcr.io/octabyte-io/paperstack-api:1.2.3',
        '  web:',
        '    image: ghcr.io/octabyte-io/paperstack-web:1.2.3',
        '',
      ].join('\n'),
    );
  });

  it('refuses a compose file that does not have both image lines', () => {
    const apiOnly = compose.replace(/ {2}web:\n.*\n/, '');
    expect(() => setImageVersions(apiOnly, '1.2.3')).toThrow(
      'expected the paperstack-api and paperstack-web image lines',
    );
  });
});
