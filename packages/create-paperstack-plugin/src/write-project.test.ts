import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newWorkingFolder, readJson } from './test-create.js';
import { writeProject } from './write-project.js';

/** The `paperstack` range and SDK peer range of a project written for PaperStack `version`. */
async function rangesFor(version: string) {
  const folder = await newWorkingFolder();
  await writeProject(folder, { name: 'my-plugin', displayName: 'My Plugin' }, version);
  const manifest = await readJson(join(folder, 'manifest.json'));
  const packageJson = await readJson(join(folder, 'package.json'));
  const peers = packageJson.peerDependencies as Record<string, string>;
  return {
    paperstack: manifest.paperstack,
    sdk: peers['@octabyte-io/paperstack-plugin-sdk'],
  };
}

describe('the ranges the scaffold writes', () => {
  it.each([
    ['1.3.0', '^1.3.0'],
    ['1.3.7', '^1.3.0'],
    ['2.0.1', '^2.0.0'],
  ])(
    'are ^<major>.<minor>.0 for both on PaperStack %s, fitting every later minor',
    async (version, range) => {
      expect(await rangesFor(version)).toEqual({ paperstack: range, sdk: range });
    },
  );

  it.each([
    ['0.12.4', '>=0.12.0 <0.13.0', '^0.12.0'],
    ['0.2.0', '>=0.2.0 <0.3.0', '^0.2.0'],
  ])('keep to one minor on PaperStack 0.x, such as %s', async (version, paperstack, sdk) => {
    expect(await rangesFor(version)).toEqual({ paperstack, sdk });
  });
});
