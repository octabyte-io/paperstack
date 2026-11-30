// Builds the `/testing` entry into `dist/testing/index.js`, in place of the files TypeScript
// writes for it (their types stay), with the code for plugin data in a file of its own that only
// a plugin with migrations loads. PaperStack's private rules it reads (the shared limits, the
// public OpenAPI file with its error codes, the plugin data rules) are bundled in, so the
// published SDK names no `@paperstack/*` package (ADR 0104); the SDK's own dependencies and its
// peer dependencies stay outside, shared with the plugin's own copies.
import { readdir, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { build, type Plugin } from 'esbuild';

import { saveMetafile, withMetafile } from './metafile.ts';

import sdkPackage from '../package.json' with { type: 'json' };

// The entry reads the SDK's version and peer dependencies from its package.json: only those go
// in, never the workspace's own names around it.
const versionOnly: Plugin = {
  name: 'version-only',
  setup(hooks) {
    hooks.onLoad({ filter: /plugin-sdk\/package\.json$/ }, () => ({
      contents: JSON.stringify({
        version: sdkPackage.version,
        peerDependencies: sdkPackage.peerDependencies,
      }),
      loader: 'json',
    }));
  },
};

const testingFolder = new URL('../dist/testing', import.meta.url).pathname;

// The files TypeScript wrote, which the bundle holds.
for (const entry of await readdir(testingFolder, { recursive: true, withFileTypes: true })) {
  if (entry.isFile() && entry.name.endsWith('.js')) await rm(join(entry.parentPath, entry.name));
}

const result = await build({
  entryPoints: [new URL('../src/testing/index.ts', import.meta.url).pathname],
  outdir: testingFolder,
  splitting: true,
  chunkNames: '[name]-[hash]',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  external: [...Object.keys(sdkPackage.dependencies), ...Object.keys(sdkPackage.peerDependencies)],
  plugins: [versionOnly],
  legalComments: 'none',
  logLevel: 'warning',
  ...withMetafile,
});
saveMetafile('testing', result);

/** The type files `index.d.ts` reaches through relative imports, inside the testing folder. */
async function reachedTypes(): Promise<Set<string>> {
  const reached = new Set<string>();
  const waiting = [join(testingFolder, 'index.d.ts')];
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    if (reached.has(file)) continue;
    reached.add(file);
    const text = await readFile(file, 'utf8');
    for (const [, relative = ''] of text.matchAll(/(?:from |import\()'(\.[^']+)\.js'/gu)) {
      const next = join(dirname(file), `${relative}.d.ts`);
      if (next.startsWith(testingFolder)) waiting.push(next);
    }
  }
  return reached;
}

// The types no public type reaches (the in-memory PaperStack's own, some naming the private rules
// bundled in).
const reached = await reachedTypes();
for (const entry of await readdir(testingFolder, { recursive: true, withFileTypes: true })) {
  const path = join(entry.parentPath, entry.name);
  if (entry.isFile() && entry.name.endsWith('.d.ts') && !reached.has(path)) await rm(path);
}
