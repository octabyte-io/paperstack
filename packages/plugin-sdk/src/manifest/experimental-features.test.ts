import { describe, expect, it } from 'vitest';

import { checkManifest } from './index.js';
import { checkManifestWith } from './check-manifest.js';
import { experimentalFeatures, type ExperimentalFeature } from './experimental-features.js';
import { manifestSchema } from './manifest-schema.js';
import { sentVersions } from './event-entries.js';

const hello = {
  name: 'hello',
  version: '1.0.0',
  displayName: 'Hello',
  paperstack: '^1.0.0',
  scopes: ['documents:read'],
  events: [],
};

/** A feature for this test alone: nothing is experimental at 1.0. It is "used" by any `requires`. */
const trial: ExperimentalFeature = {
  name: 'test.needs-plugins',
  usedBy: (fields) => Object.hasOwn(fields, 'requires'),
};

const check = (manifest: object) => checkManifestWith(manifest, sentVersions, [trial]);

describe('the experimental opt-in list', () => {
  it('refuses a manifest using an experimental feature it does not list, naming the feature', () => {
    expect(check({ ...hello, requires: { ocr: '^1.0.0' } })).toEqual({
      ok: false,
      warnings: [],
      problems: [
        'The manifest uses the experimental feature "test.needs-plugins": add it to "experimental" to use it, as in "experimental": ["test.needs-plugins"]',
      ],
    });
    expect(
      check({ ...hello, requires: { ocr: '^1.0.0' }, experimental: ['other.feature'] }).ok,
    ).toBe(false);
  });

  it('accepts it once the manifest lists the feature, and answers the list', () => {
    const manifest = {
      ...hello,
      requires: { ocr: '^1.0.0' },
      experimental: ['test.needs-plugins'],
    };

    expect(check(manifest)).toEqual({ ok: true, manifest, warnings: [] });
  });

  it('asks nothing of a manifest that does not use the feature', () => {
    expect(check(hello)).toEqual({ ok: true, manifest: hello, warnings: [] });
  });

  it('accepts a feature PaperStack no longer knows, so a graduated or removed one never refuses a plugin', () => {
    expect(checkManifest({ ...hello, experimental: ['graduated.feature'] }).ok).toBe(true);
    expect(checkManifest({ ...hello, experimental: [] }).ok).toBe(true);
  });

  it('refuses an experimental field that is no list of names', () => {
    for (const experimental of ['test.needs-plugins', [1], {}])
      expect(checkManifest({ ...hello, experimental })).toEqual({
        ok: false,
        warnings: [],
        problems: ['"experimental" must be a list of the experimental features the plugin uses'],
      });
  });
});

/** Every `x-experimental` mark in `schema`: the feature each names. */
function marksIn(schema: unknown): string[] {
  if (typeof schema !== 'object' || schema === null) return [];
  return Object.entries(schema).flatMap(([key, value]) =>
    key === 'x-experimental' ? [String(value)] : marksIn(value),
  );
}

describe('the experimental features', () => {
  it('each mark their part of the JSON Schema with their name, and every mark names one', () => {
    const marks = marksIn(manifestSchema());

    expect(new Set(marks)).toEqual(new Set(experimentalFeatures.map(({ name }) => name)));
  });
});
