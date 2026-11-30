// Keeps the starter working: a project scaffolded from the template, linked to the workspace SDK,
// must type-check with its own tsconfig, pass the SDK's manifest check and pass its own example
// test with `npm test`.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { checkManifest } from '@octabyte-io/paperstack-plugin-sdk/manifest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { create } from './test-create.js';

const require = createRequire(import.meta.url);
const packageFolder = fileURLToPath(new URL('..', import.meta.url));
const repoFolder = join(packageFolder, '../..');
/** The guides as published on GitHub at the project's release tag (ADR 0128). */
const guidesAtTag = 'https://github.com/octabyte-io/paperstack/blob/v{{version}}/docs/guide/';

const readJson = async (path: string): Promise<Record<string, Record<string, string>>> =>
  JSON.parse(await readFile(path, 'utf8')) as Record<string, Record<string, string>>;

let workingFolder: string;
let project: string;

/** Links `node_modules/<name>` in the project to this package's own copy of `name`. */
async function link(name: string): Promise<void> {
  const target = join(project, 'node_modules', name);
  await mkdir(dirname(target), { recursive: true });
  await symlink(await realpath(join(packageFolder, 'node_modules', name)), target, 'dir');
}

beforeAll(async () => {
  workingFolder = await mkdtemp(join(tmpdir(), 'create-paperstack-plugin-template-'));
  project = join(workingFolder, 'my-plugin');
  const { code } = await create(['my-plugin', '--yes', '--no-install', '--no-git'], {
    workingFolder,
    nodeVersion: process.versions.node,
  });
  if (code !== 0) throw new Error(`The scaffold stopped with exit code ${String(code)}`);
  await link('@octabyte-io/paperstack-plugin-sdk');
  await link('@types/node');
  await link('vitest');
});

afterAll(async () => {
  await rm(workingFolder, { recursive: true, force: true });
});

it('type-checks with its own tsconfig against the workspace SDK', async () => {
  const tsc = require.resolve('typescript/bin/tsc');

  const run = promisify(execFile)(process.execPath, [tsc, '--noEmit', '-p', project]);

  await expect(run).resolves.toMatchObject({ stdout: '' });
});

it('passes its own example tests with npm test, with only Node', async () => {
  // The env as an author's shell has it (none of pnpm's npm settings or this Vitest run's own),
  // with no colours in the output.
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) => !/^(npm_|VITEST|NODE_OPTIONS$|FORCE_COLOR$)/iu.test(key),
      ),
    ),
    NO_COLOR: '1',
  };

  const run = promisify(execFile)('npm', ['test'], { cwd: project, env });

  const { stdout } = await run;
  expect(stdout).toMatch(/Tests\s+2 passed/u);
});

it('writes a manifest the SDK’s manifest check accepts', async () => {
  const check = checkManifest(await readJson(join(project, 'manifest.json')));

  expect(check.ok ? [] : check.problems).toEqual([]);
  expect(check.warnings).toEqual([]);
});

it.each(['typescript', 'vitest'])('pins %s to the version the repo checks with', async (tool) => {
  const template = await readJson(join(packageFolder, 'template/package.json'));
  const repo = await readJson(join(repoFolder, 'package.json'));

  expect(template.devDependencies?.[tool]).toBe(repo.devDependencies?.[tool]);
});

it('names no version of PaperStack in the template', async () => {
  const { version } = (await readJson(join(packageFolder, 'package.json'))) as unknown as {
    version: string;
  };
  const files = await readdir(join(packageFolder, 'template'), { recursive: true });
  for (const file of files) {
    const text = await readFile(join(packageFolder, 'template', file), 'utf8').catch(() => '');
    expect(text, file).not.toContain(version);
  }
});

it('links the README only to guide pages and headings the repo has, at the release tag', async () => {
  const readme = await readFile(join(packageFolder, 'template/README.md'), 'utf8');
  const linked = [...readme.matchAll(/\]\(([^)]+)\)/gu)].map(([, address = '']) => address);
  // Its links about PaperStack (outside sites such as Vitest's aside): GitHub's or npm's pages.
  const outside = linked.filter((address) => /github\.com|npmjs\.com/u.test(address));

  // Every one is a guide page at the release tag, none to the SDK's npm page.
  expect(outside.filter((address) => !address.startsWith(guidesAtTag))).toEqual([]);
  for (const address of outside) {
    const [page = '', part] = address.slice(guidesAtTag.length).split('#');
    const text = await readFile(join(repoFolder, 'docs/guide', page), 'utf8');
    // Each heading's anchor as GitHub makes it: lower case, punctuation dropped, `-` for spaces.
    const anchors = text
      .split('\n')
      .filter((line) => line.startsWith('#'))
      .map((line) =>
        line
          .replace(/^#+ /u, '')
          .toLowerCase()
          .replaceAll(/[^\p{L}\p{N} -]/gu, '')
          .replaceAll(' ', '-'),
      );
    if (part !== undefined) expect(anchors, address).toContain(part);
  }
  expect(outside).toEqual(
    expect.arrayContaining([
      `${guidesAtTag}developer/testing.md`,
      `${guidesAtTag}developer/publishing.md`,
      `${guidesAtTag}developer/new-paperstack-versions.md`,
      `${guidesAtTag}licensing.md#plugins`,
    ]),
  );
});
