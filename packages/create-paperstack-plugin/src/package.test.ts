import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';

it('needs no private @paperstack package once installed from npm', async () => {
  const packageJson = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ) as Record<string, Record<string, string> | undefined>;

  const installed = [
    ...Object.keys(packageJson.dependencies ?? {}),
    ...Object.keys(packageJson.peerDependencies ?? {}),
    ...Object.keys(packageJson.optionalDependencies ?? {}),
  ];

  expect(installed.filter((name) => name.startsWith('@paperstack/'))).toEqual([]);
});
