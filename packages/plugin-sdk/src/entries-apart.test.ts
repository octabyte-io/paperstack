// The api imports the SDK's `.`, `/data`, `/manifest` and `/core` entries, so the test environment must never
// load into the real server: none of their source files may import a `/testing` file or PGlite,
// however far down.
import { readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

const source = new URL('.', import.meta.url).pathname;

/** What `file` imports: SDK source files by a relative path (as `.ts` or `.tsx`), and packages. */
async function importsOf(file: string): Promise<{ files: string[]; packages: string[] }> {
  const text = await readFile(file, 'utf8');
  // `import.meta.resolve(...)` too, which is how PGlite's address is found.
  const specifiers = [...text.matchAll(/(?:from|import|resolve)\s*\(?\s*'([^']+)'/gu)].map(
    ([, specifier = '']) => specifier,
  );
  const relativeOnes = specifiers.filter((specifier) => specifier.startsWith('.'));
  return {
    files: relativeOnes.map((specifier) =>
      join(dirname(file), specifier.replace(/\.js$/u, file.endsWith('.tsx') ? '.tsx' : '.ts')),
    ),
    packages: specifiers.filter((specifier) => !specifier.startsWith('.')),
  };
}

/** Every SDK source file `entry` reaches through its imports, itself included, and their packages. */
async function reachedFrom(entry: string): Promise<{ files: string[]; packages: Set<string> }> {
  const reached = new Set<string>();
  const packages = new Set<string>();
  const waiting = [join(source, entry)];
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    if (reached.has(file) || !file.startsWith(source)) continue;
    reached.add(file);
    const imports = await importsOf(file);
    waiting.push(...imports.files);
    for (const name of imports.packages) packages.add(name);
  }
  return { files: [...reached].map((file) => relative(source, file)), packages };
}

describe('the production entries', () => {
  it.each(['index.ts', 'data/index.ts', 'manifest/index.ts', 'core/index.ts'])(
    '%s never imports a /testing file',
    async (entry) => {
      const { files } = await reachedFrom(entry);

      expect(files.length).toBeGreaterThan(1);
      expect(files.filter((file) => file.startsWith('testing/'))).toEqual([]);
    },
  );

  it.each(['index.ts', 'data/index.ts', 'manifest/index.ts', 'core/index.ts'])(
    '%s never imports PGlite',
    async (entry) => {
      const { packages } = await reachedFrom(entry);

      expect(packages.size).toBeGreaterThan(0);
      expect([...packages].filter((name) => name.includes('pglite'))).toEqual([]);
    },
  );

  it('sees PGlite where the /testing entry loads it', async () => {
    const { packages } = await reachedFrom('testing/index.ts');

    expect(packages).toContain('@electric-sql/pglite');
  });
});
