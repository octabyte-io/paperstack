// AI's `build` makes its server code and its plugin UI file together (the tests run after it), so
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

describe("AI's build", () => {
  it('makes its server code, with its jobs, calls and events', async () => {
    const server = (await import(built('index.js').href)) as {
      default: { jobs: object; calls: object; events: object };
    };

    expect(Object.keys(server.default.jobs)).toEqual(['suggest', 'suggest-listed']);
    expect(Object.keys(server.default.calls)).toEqual([
      'suggestions',
      'suggest',
      'connection',
      'test-connection',
      'decide',
      'match-tag',
      'check-value',
      'undo',
    ]);
    expect(Object.keys(server.default.events)).toEqual([
      'version.text_read',
      'version.text_saved',
      'document.deleted',
    ]);
  });

  it('leaves its tests and its screens out of the server code', () => {
    expect(existsSync(built('manifest.test.js'))).toBe(false);
    expect(existsSync(built('connection-section.js'))).toBe(false);
    expect(existsSync(built('suggestions-section.js'))).toBe(false);
  });

  it('makes its UI file with its section and Connection box, reading React and the /ui entry from the page', async () => {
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
          react: {
            useState: () => [],
            useEffect: () => undefined,
            useCallback: (given: unknown) => given,
          },
          'react/jsx-runtime': { jsx: () => null, jsxs: () => null, Fragment: null },
          '@octabyte-io/paperstack-plugin-sdk/ui': {
            defineUI: (given: unknown) => given,
            Alert: () => null,
            Button: () => null,
          },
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

    expect(Object.keys(file.default.sections)).toEqual(['suggestions']);
    expect(Object.keys(file.default.settingsSections)).toEqual(['connection']);
    expect(read).toEqual(
      new Set(['react', 'react/jsx-runtime', '@octabyte-io/paperstack-plugin-sdk/ui']),
    );
  });
});
