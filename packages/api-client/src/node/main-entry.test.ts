// Cross-cutting, so named for the behaviour: it checks every module of the main entry, not one file.
// The main entry runs in browsers, Bun and Deno too, so nothing it loads may be Node's own.
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const sourceDir = new URL('../', import.meta.url);

/** Every module the main entry loads, followed from `index.ts` through its relative imports. */
async function modulesOfMainEntry(): Promise<{ files: string[]; packages: string[] }> {
  const files = new Set<string>();
  const packages = new Set<string>();
  const waiting = ['index.ts'];
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    const text = await readFile(new URL(file, sourceDir), 'utf8');
    for (const [, specifier = ''] of text.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)) {
      if (!specifier.startsWith('.')) packages.add(specifier);
      else
        waiting.push(
          new URL(specifier, new URL(file, sourceDir)).pathname
            .slice(sourceDir.pathname.length)
            .replace(/\.js$/, '.ts'),
        );
    }
  }
  return { files: [...files], packages: [...packages] };
}

describe('the main entry', () => {
  it('loads no package and no Node-only module, nor anything of the /node entry', async () => {
    const { files, packages } = await modulesOfMainEntry();
    expect(files).toContain('paper-stack.ts');
    expect(files).toContain('upload-body.ts');
    expect(packages).toEqual([]);
    expect(files.filter((file) => file.startsWith('node/'))).toEqual([]);
  });
});
