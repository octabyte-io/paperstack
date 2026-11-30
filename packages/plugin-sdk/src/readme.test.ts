// The SDK's README is what npm shows on the package's page: a short front page linking to the
// Developer guide, which holds the full docs (its facts are checked in guide-pages.test.ts). The
// docs checks at the repo's root check its links and code samples.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageFolder = fileURLToPath(new URL('..', import.meta.url));

describe('the SDK README', () => {
  it('ships in the packed package', () => {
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

    expect(files.map(({ path }) => path)).toContain('README.md');
  }, 60_000);
});
