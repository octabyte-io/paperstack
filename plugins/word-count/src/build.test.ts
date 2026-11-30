// Word count's one `build` makes its (empty) server code and its plugin UI file together (the
// tests run after it), so `pnpm dev` and the smoke test load both alike.
import { readFile } from 'node:fs/promises';

import { sharedObjectName } from '@octabyte-io/paperstack-plugin-dev/ui-build';
import { afterEach, describe, expect, it } from 'vitest';

const built = (file: string) => new URL(`../dist/${file}`, import.meta.url);

afterEach(() => {
  Reflect.deleteProperty(globalThis, sharedObjectName);
});

describe("Word count's build", () => {
  it('makes its server code and a UI file that reads React and the /ui entry from the page', async () => {
    const server = (await import(built('index.js').href)) as { default: object };
    expect(server.default).toEqual({});

    const ui = await readFile(built('ui.js'), 'utf8');
    expect(ui).not.toMatch(
      /__CLIENT_INTERNALS|react\.(production|development)|ReactSharedInternals/,
    );
    Reflect.set(globalThis, sharedObjectName, {
      react: { useState: () => [], useEffect: () => undefined },
      'react/jsx-runtime': { jsx: () => null },
      '@octabyte-io/paperstack-plugin-sdk/ui': { defineUI: (given: unknown) => given },
    });
    const file = (await import(`${built('ui.js').href}?shared`)) as {
      default: { sections: Record<string, unknown> };
    };

    expect(Object.keys(file.default.sections)).toEqual(['count']);
  });
});
