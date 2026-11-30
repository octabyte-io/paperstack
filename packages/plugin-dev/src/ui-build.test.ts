import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { pluginUIBuild, sharedObjectName } from './ui-build.js';

// A tiny plugin UI file, as an author writes it: React, JSX and the `/ui` entry.
const uiSource = `
import { useState } from 'react';
import { Pill, defineUI } from '@octabyte-io/paperstack-plugin-sdk/ui';

function Reason({ document }) {
  const [tag] = useState('PDF');
  return <Pill>{tag} for {document.title}</Pill>;
}

export default defineUI({ sections: { reason: Reason } });
`;

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'plugin-ui-build-'));
  await writeFile(join(folder, 'ui.jsx'), uiSource);
});

afterEach(async () => {
  Reflect.deleteProperty(globalThis, sharedObjectName);
  await rm(folder, { recursive: true, force: true });
});

/** Builds the tiny UI file with the build setting, as a plugin's `build` script would. */
async function buildUI(): Promise<string> {
  const outfile = join(folder, 'dist', 'ui.js');
  await build({
    entryPoints: [join(folder, 'ui.jsx')],
    outfile,
    bundle: true,
    format: 'esm',
    logLevel: 'silent',
    plugins: [pluginUIBuild()],
  });
  return outfile;
}

describe('the plugin UI build setting', () => {
  it('leaves React out of the built file', async () => {
    const built = await readFile(await buildUI(), 'utf8');

    // React's own code names its internals and version; a copy of it would carry them.
    expect(built).not.toMatch(
      /__CLIENT_INTERNALS|react\.(production|development)|ReactSharedInternals/,
    );
    expect(built).toContain(sharedObjectName);
  });

  it("reads react, react/jsx-runtime and the /ui entry from the page's shared object", async () => {
    const outfile = await buildUI();
    const read: string[] = [];
    const shared = {
      react: { useState: (value: unknown) => [value] },
      'react/jsx-runtime': {
        jsx: (type: unknown, props: unknown) => ({ type, props }),
        jsxs: (type: unknown, props: unknown) => ({ type, props }),
      },
      '@octabyte-io/paperstack-plugin-sdk/ui': {
        Pill: 'the shared Pill',
        defineUI: (ui: unknown) => ui,
      },
    };
    Reflect.set(
      globalThis,
      sharedObjectName,
      new Proxy(shared, {
        get: (target, name: string) => {
          read.push(name);
          return target[name as keyof typeof shared];
        },
      }),
    );

    const file = (await import(pathToFileURL(outfile).href)) as {
      default: { sections: { reason: (props: object) => { type: unknown } } };
    };
    const drawn = file.default.sections.reason({ document: { title: 'Invoice' } });

    expect(drawn.type).toBe('the shared Pill');
    expect(new Set(read)).toEqual(
      new Set(['react', 'react/jsx-runtime', '@octabyte-io/paperstack-plugin-sdk/ui']),
    );
  });

  it('says so when the file is loaded outside a PaperStack page', async () => {
    const outfile = await buildUI();

    await expect(import(pathToFileURL(outfile).href)).rejects.toThrow(/PaperStack/);
  });
});
