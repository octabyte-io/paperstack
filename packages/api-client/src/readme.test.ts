// The api client's README is what npm shows on the package's page, so it must ship in the packed
// package, beside the example it copies a part of. The docs checks at the repo's root check its
// links and that its code is a copy of that example.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageFolder = fileURLToPath(new URL('..', import.meta.url));

describe('the api client README', () => {
  it('ships in the packed package, with the example it copies from', () => {
    // npm alone, without the npm_* settings a pnpm script hands down.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !name.toLowerCase().startsWith('npm_')),
    );
    const packed = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: packageFolder,
      encoding: 'utf8',
      env,
    });
    const [{ files }] = JSON.parse(packed) as [{ files: { path: string }[] }];

    expect(files.map(({ path }) => path)).toEqual(
      expect.arrayContaining(['README.md', 'examples/file-invoice.ts']),
    );
  }, 60_000);
});
