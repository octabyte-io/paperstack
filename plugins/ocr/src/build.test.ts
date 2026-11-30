// OCR's `build` makes its server code and its plugin UI file together (the tests run after it), so
// `pnpm dev`, the api's tests, the image and the smoke test load the same `dist/index.js` and
// `dist/ui.js`.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { sharedObjectName } from '@octabyte-io/paperstack-plugin-dev/ui-build';
import { afterEach, describe, expect, it } from 'vitest';

const built = (file: string) => new URL(`../dist/${file}`, import.meta.url);

afterEach(() => {
  Reflect.deleteProperty(globalThis, sharedObjectName);
});

describe("OCR's build", () => {
  it('makes its server code, with its event handlers, jobs and calls', async () => {
    const server = (await import(built('index.js').href)) as {
      default: { events: object; jobs: object; calls: object };
    };

    expect(Object.keys(server.default.events)).toEqual([
      'document.created',
      'version.created',
      'document.deleted',
    ]);
    expect(Object.keys(server.default.jobs)).toEqual(['read-text', 'read-documents']);
    expect(Object.keys(server.default.calls)).toEqual(['status', 'run-ocr', 'languages']);
  });

  it('leaves its tests and its screens out of the server code', () => {
    expect(existsSync(built('ocr.test.js'))).toBe(false);
    expect(existsSync(built('ui.test.js'))).toBe(false);
    expect(existsSync(built('use-ocr-status.js'))).toBe(false);
  });

  it('makes its UI file with its OCR section and its languages box, reading React and the /ui entry from the page', async () => {
    const ui = await readFile(built('ui.js'), 'utf8');
    // React's own code names its internals and version; a copy of it would carry them.
    expect(ui).not.toMatch(
      /__CLIENT_INTERNALS|react\.(production|development)|ReactSharedInternals/,
    );
    const read = new Set<string>();
    Reflect.set(
      globalThis,
      sharedObjectName,
      new Proxy(
        {
          react: { useState: () => [], useEffect: () => undefined, useRef: () => ({}) },
          'react/jsx-runtime': { jsx: () => null, jsxs: () => null, Fragment: null },
          '@octabyte-io/paperstack-plugin-sdk/ui': { defineUI: (given: unknown) => given },
        },
        {
          get: (shared, name: string) => {
            read.add(name);
            return shared[name as keyof typeof shared];
          },
        },
      ),
    );
    const file = (await import(`${built('ui.js').href}?shared`)) as {
      default: { sections: Record<string, unknown>; settingsSections: Record<string, unknown> };
    };

    expect(Object.keys(file.default.sections)).toEqual(['ocr']);
    expect(Object.keys(file.default.settingsSections)).toEqual(['languages']);
    expect(read).toEqual(
      new Set(['react', 'react/jsx-runtime', '@octabyte-io/paperstack-plugin-sdk/ui']),
    );
  });
});
