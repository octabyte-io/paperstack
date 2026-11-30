// Auto-tag's one `build` makes its server code and its plugin UI file together (the tests run
// after it), so `pnpm dev`, the api's tests and the smoke test load both alike.
import { readFile } from 'node:fs/promises';

import { sharedObjectName } from '@octabyte-io/paperstack-plugin-dev/ui-build';
import { afterEach, describe, expect, it } from 'vitest';

const built = (file: string) => new URL(`../dist/${file}`, import.meta.url);

afterEach(() => {
  Reflect.deleteProperty(globalThis, sharedObjectName);
});

describe("auto-tag's build", () => {
  it('makes its server code and its UI file', async () => {
    const server = (await import(built('index.js').href)) as { default: { calls: object } };

    expect(Object.keys(server.default.calls)).toEqual([
      'retag',
      'reason',
      'history',
      'facts',
      'rules',
      'clear-history',
    ]);
    expect((await readFile(built('ui.js'), 'utf8')).length).toBeGreaterThan(0);
  });

  it('leaves React and the /ui entry out of the UI file, reading them from the page', async () => {
    const ui = await readFile(built('ui.js'), 'utf8');

    // React's own code names its internals and version; a copy of it would carry them.
    expect(ui).not.toMatch(
      /__CLIENT_INTERNALS|react\.(production|development)|ReactSharedInternals/,
    );
    const read: string[] = [];
    Reflect.set(
      globalThis,
      sharedObjectName,
      new Proxy(
        {
          react: { useState: () => [] },
          'react/jsx-runtime': { jsx: () => null },
          '@octabyte-io/paperstack-plugin-sdk/ui': { defineUI: (given: unknown) => given },
        },
        {
          get: (shared, name: string) => {
            read.push(name);
            return shared[name as keyof typeof shared];
          },
        },
      ),
    );
    const file = (await import(`${built('ui.js').href}?shared`)) as {
      default: { sections: Record<string, unknown> };
    };

    expect(Object.keys(file.default.sections)).toEqual(['reason']);
    expect(new Set(read)).toEqual(
      new Set(['react', 'react/jsx-runtime', '@octabyte-io/paperstack-plugin-sdk/ui']),
    );
  });
});
