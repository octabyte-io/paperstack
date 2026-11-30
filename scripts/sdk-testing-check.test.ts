import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { noticesProblem, privateNamesIn } from './sdk-testing-check.ts';

let folder = '';

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

/** An unpacked package folder holding `files`, by path inside it. */
async function unpacked(files: Record<string, string>): Promise<string> {
  folder = await mkdtemp(join(tmpdir(), 'sdk-testing-check-test-'));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
  return folder;
}

describe('privateNamesIn', () => {
  const packageJson = (fields: object) =>
    JSON.stringify({ name: '@octabyte-io/paperstack-plugin-sdk', ...fields });

  it('finds nothing in a package whose files and dependencies name only public packages', async () => {
    const found = await privateNamesIn(
      await unpacked({
        'package.json': packageJson({
          dependencies: { '@octabyte-io/paperstack-api-client': '0.2.0' },
          // npm never installs these for whoever installs the package.
          devDependencies: { '@paperstack/config': 'workspace:*' },
        }),
        'dist/testing/index.js': "import { PaperStack } from '@octabyte-io/paperstack-api-client';",
      }),
    );

    expect(found).toEqual([]);
  });

  it('names each file that names a private package, and each private package it names', async () => {
    const found = await privateNamesIn(
      await unpacked({
        'package.json': packageJson({
          peerDependencies: { '@paperstack/plugin-data': '0.2.0' },
        }),
        'dist/testing/index.js':
          "import { limits } from '@paperstack/limits';\nimport '@paperstack/limits/plain-json';",
        'dist/testing/index.d.ts': "import type { Database } from '@paperstack/plugin-data';",
        'dist/index.js': 'export const nothingPrivate = true;',
      }),
    );

    expect(found).toEqual([
      'dist/testing/index.d.ts names @paperstack/plugin-data',
      'dist/testing/index.js names @paperstack/limits',
      'package.json names @paperstack/plugin-data',
    ]);
  });
});

describe('noticesProblem', () => {
  it('finds nothing wrong with a package holding its third-party notices', async () => {
    const problem = await noticesProblem(
      await unpacked({
        'package.json': '{}',
        'THIRD-PARTY-NOTICES.txt': 'react 19.3.0\nMIT\n',
      }),
    );

    expect(problem).toBeUndefined();
  });

  it('says the notices file is missing from a package without one', async () => {
    const problem = await noticesProblem(
      await unpacked({ 'package.json': '{}', 'dist/ui/index.js': 'export {};' }),
    );

    expect(problem).toBe('THIRD-PARTY-NOTICES.txt is missing');
  });

  it('says the notices file is empty when it holds nothing', async () => {
    const problem = await noticesProblem(
      await unpacked({ 'package.json': '{}', 'THIRD-PARTY-NOTICES.txt': '' }),
    );

    expect(problem).toBe('THIRD-PARTY-NOTICES.txt is empty');
  });
});
