import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runPaperstackCommand } from './paperstack.js';
import {
  changeProject,
  helloProject,
  helloUIProject,
  type ProjectFiles,
  removeProject,
  writeProject,
} from './test-projects.js';

// A PaperStack sending document.moved in version 1, replaced by version 2, and with `requires`
// deprecated: the SDK's manifest check reads a plugin project against it, as no real event
// version is replaced and nothing is deprecated yet.
vi.mock(import('@octabyte-io/paperstack-plugin-sdk/manifest'), async (importOriginal) => {
  const manifest = await importOriginal();
  const sent = { 'document.moved': { versions: [1, 2], bare: 1, replacedBy: { 1: 2 } } };
  const deprecated = {
    fields: { requires: { use: 'a check in the plugin’s own code', since: '1.3' } },
    extensionPoints: {},
  };
  return {
    ...manifest,
    checkManifest: (value: unknown) => manifest.checkManifest(value, sent, deprecated),
  };
});

const projects: string[] = [];

afterEach(async () => {
  await Promise.all(projects.splice(0).map(removeProject));
});

/** Writes a project from `files` and runs `paperstack <args>` in it, answering the exit code and what it printed. */
async function run(args: string[], files: ProjectFiles = helloProject()) {
  const folder = await writeProject(files);
  projects.push(folder);
  return { folder, ...(await runIn(folder, args)) };
}

async function runIn(folder: string, args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runPaperstackCommand(
    args,
    {},
    { out: (line) => out.push(line), err: (line) => err.push(line) },
    { folder },
  );
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const readJson = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(path, 'utf8')) as unknown;

describe('paperstack build', () => {
  it('writes the ready-to-run plugin folder named after the plugin', async () => {
    const { folder, code, out } = await run(['build']);

    expect(code).toBe(0);
    expect(out).toMatch(/^Built build\/hello in \d+\.\d s$/);
    const built = join(folder, 'build', 'hello');
    expect((await readdir(built)).sort()).toEqual(['dist', 'manifest.json', 'package.json']);
    expect(await readdir(join(built, 'dist'))).toEqual(['index.js']);
    expect(await readJson(join(built, 'package.json'))).toEqual({
      name: 'hello-plugin',
      version: '1.2.3',
      type: 'module',
      main: 'dist/index.js',
    });
    expect(await readJson(join(built, 'manifest.json'))).toEqual({
      name: 'hello',
      version: '1.2.3',
      displayName: 'Hello',
    });
  });

  it('prints each manifest warning as one line and still builds', async () => {
    const { code, out, err } = await run(['build'], {
      ...helloProject(),
      'manifest.json': `${JSON.stringify({ name: 'hello', version: '1.2.3', displayName: 'Hello', paperstack: '>=1.0.0' })}\n`,
    });

    expect(code).toBe(0);
    expect(err).toBe('');
    expect(out.split('\n')).toEqual([
      expect.stringMatching(/^Built build\/hello in \d+\.\d s$/),
      'Warning: "paperstack" is >=1.0.0, which has no upper end, so the plugin would also load on PaperStack 2.0, where breaks are allowed: write ^1.0.0 instead',
    ]);
  });

  it('warns, still building, when the plugin listens to a replaced event version', async () => {
    const { code, out } = await run(['build'], {
      ...helloProject(),
      'manifest.json': `${JSON.stringify({ name: 'hello', version: '1.2.3', displayName: 'Hello', paperstack: '^1.0.0', scopes: ['documents:read'], events: ['document.moved'] })}\n`,
    });

    expect(code).toBe(0);
    expect(out.split('\n')).toEqual([
      expect.stringMatching(/^Built build\/hello in \d+\.\d s$/),
      'Warning: Hello listens to document.moved version 1, which is replaced by version 2. Listen to "document.moved@2" to get it.',
    ]);
  });

  it('warns, still building, when the manifest uses a deprecated part', async () => {
    const { code, out } = await run(['build'], {
      ...helloProject(),
      'manifest.json': `${JSON.stringify({ name: 'hello', version: '1.2.3', displayName: 'Hello', paperstack: '^1.0.0', scopes: [], events: [], requires: { 'auto-tag': '^1.0.0' } })}\n`,
    });

    expect(code).toBe(0);
    expect(out.split('\n')).toEqual([
      expect.stringMatching(/^Built build\/hello in \d+\.\d s$/),
      'Warning: Hello uses "requires", deprecated since PaperStack 1.3: use a check in the plugin’s own code instead. It works until PaperStack 2.0.',
    ]);
  });

  it('leaves the SDK and drizzle-orm as imports and brings every other library along', async () => {
    const { folder } = await run(['build']);

    const bundle = await readFile(join(folder, 'build/hello/dist/index.js'), 'utf8');
    expect(bundle).toMatch(/from ["']@octabyte-io\/paperstack-plugin-sdk["']/);
    expect(bundle).toMatch(/from ["']@octabyte-io\/paperstack-plugin-sdk\/data["']/);
    expect(bundle).toMatch(/from ["']drizzle-orm["']/);
    expect(bundle).not.toMatch(/["']shout-words["']/);
    expect(bundle).toContain('-shouted');
  });

  it('copies the migrations along when the project has them', async () => {
    const { folder, code } = await run(['build'], {
      ...helloProject(),
      'migrations/0001_notes.sql': 'CREATE TABLE notes (id text);\n',
    });

    expect(code).toBe(0);
    expect(await readFile(join(folder, 'build/hello/migrations/0001_notes.sql'), 'utf8')).toBe(
      'CREATE TABLE notes (id text);\n',
    );
  });

  it('builds the folder afresh, leaving nothing of an earlier build behind', async () => {
    const { folder } = await run(['build'], {
      ...helloProject(),
      'migrations/0001_notes.sql': 'CREATE TABLE notes (id text);\n',
    });
    await rm(join(folder, 'migrations'), { recursive: true });

    expect((await runIn(folder, ['build'])).code).toBe(0);
    expect((await readdir(join(folder, 'build'))).sort()).toEqual(['hello']);
    expect((await readdir(join(folder, 'build/hello'))).sort()).toEqual([
      'dist',
      'manifest.json',
      'package.json',
    ]);
  });

  it('keeps the same built folder across a rebuild, so a running bind mount sees the new files', async () => {
    const { folder } = await run(['build']);
    const built = join(folder, 'build/hello');
    const before = await stat(built);
    await changeProject(folder, { 'src/greeting.ts': "export const greeting = 'hi again';\n" });

    expect((await runIn(folder, ['build'])).code).toBe(0);

    expect((await stat(built)).ino).toBe(before.ino);
    expect(await readFile(join(built, 'dist/index.js'), 'utf8')).toContain('hi again');
    expect(await readdir(join(folder, 'build'))).toEqual(['hello']);
  });

  it('prints a type error as the compiler gives it and keeps the earlier build', async () => {
    const { folder } = await run(['build']);
    const before = await readFile(join(folder, 'build/hello/dist/index.js'), 'utf8');
    await changeProject(folder, {
      'src/greeting.ts': "export const greeting: number = 'hello';\n",
    });

    const { code, err } = await runIn(folder, ['build']);

    expect(code).toBe(1);
    expect(err).toContain(
      "src/greeting.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.",
    );
    expect(await readFile(join(folder, 'build/hello/dist/index.js'), 'utf8')).toBe(before);
    expect(await readdir(join(folder, 'build'))).toEqual(['hello']);
  });

  it('never checks or bundles a test file', async () => {
    const { folder, code } = await run(['build'], {
      ...helloProject(),
      'src/index.test.ts':
        "const wrong: number = 'not checked';\nexport const marker = 'test-only';\n",
    });

    expect(code).toBe(0);
    expect(await readdir(join(folder, 'build/hello/dist'))).toEqual(['index.js']);
    const bundle = await readFile(join(folder, 'build/hello/dist/index.js'), 'utf8');
    expect(bundle).not.toContain('test-only');
  });

  it('prints esbuild’s error when the code can’t be bundled', async () => {
    const files = helloProject();
    delete files['node_modules/shout-words/index.js'];

    const { folder, code, err } = await run(['build'], files);

    expect(code).toBe(1);
    expect(err).toContain('Could not resolve "shout-words"');
    expect(await readdir(join(folder, 'build'))).toEqual([]);
  });

  it('refuses to run outside a plugin project', async () => {
    const { code, err } = await run(['build'], { 'package.json': '{"name":"not-a-plugin"}\n' });

    expect(code).toBe(1);
    expect(err).toContain('run this inside a plugin project');
  });
});

describe('paperstack build with a plugin UI file', () => {
  const withManifest = (manifest: Record<string, unknown>): ProjectFiles => ({
    ...helloUIProject(),
    'manifest.json': JSON.stringify({ name: 'hello', version: '1.2.3', ...manifest }),
  });

  it('builds dist/ui.js with React and the /ui entry read from the shared object', async () => {
    const { folder, code } = await run(['build'], helloUIProject());

    expect(code).toBe(0);
    expect((await readdir(join(folder, 'build/hello/dist'))).sort()).toEqual(['index.js', 'ui.js']);
    const ui = await readFile(join(folder, 'build/hello/dist/ui.js'), 'utf8');
    expect(ui).toContain('ui-mood');
    expect(ui).toContain('__paperstackPluginUI');
    for (const shared of ['react', 'react/jsx-runtime', '@octabyte-io/paperstack-plugin-sdk/ui']) {
      expect(ui).toContain(`shared["${shared}"]`);
    }
    expect(ui).not.toMatch(/from ["']react/);
  });

  it('builds no dist/ui.js without src/ui.tsx', async () => {
    const { folder, code } = await run(['build']);

    expect(code).toBe(0);
    expect(await readdir(join(folder, 'build/hello/dist'))).toEqual(['index.js']);
  });

  it('fails and writes nothing when the manifest names another UI file', async () => {
    const { folder, code, err } = await run(['build'], withManifest({ ui: { file: 'ui.js' } }));

    expect(code).toBe(1);
    expect(err).toContain('manifest.json\'s "ui.file" must be "dist/ui.js"');
    expect(await readdir(folder)).not.toContain('build');
  });

  it('fails and writes nothing when the manifest names no UI file for src/ui.tsx', async () => {
    const { folder, code, err } = await run(['build'], withManifest({}));

    expect(code).toBe(1);
    expect(err).toContain('manifest.json\'s "ui.file" must be "dist/ui.js"');
    expect(await readdir(folder)).not.toContain('build');
  });

  it('fails when the manifest names dist/ui.js but there is no src/ui.tsx', async () => {
    const files = withManifest({ ui: { file: 'dist/ui.js' } });
    delete files['src/ui.tsx'];

    const { code, err } = await run(['build'], files);

    expect(code).toBe(1);
    expect(err).toContain('there is no src/ui.tsx');
  });

  it('fails and writes nothing on a type error in what src/ui.tsx reaches', async () => {
    const { folder, code, err } = await run(['build'], {
      ...helloUIProject(),
      'src/mood.ts': 'export const mood: string = 42;\n',
    });

    expect(code).toBe(1);
    expect(err).toContain("src/mood.ts(1,14): error TS2322: Type 'number'");
    expect(await readdir(folder)).not.toContain('build');
  });

  it('copies the named UI CSS file into the built folder as it is', async () => {
    const { folder, code } = await run(['build'], {
      ...withManifest({ ui: { file: 'dist/ui.js', css: 'styles/ui.css' } }),
      'styles/ui.css': '.hello { color: var(--primary); }\n',
    });

    expect(code).toBe(0);
    expect(await readFile(join(folder, 'build/hello/styles/ui.css'), 'utf8')).toBe(
      '.hello { color: var(--primary); }\n',
    );
  });

  it('fails when the named UI CSS file is missing or outside the project', async () => {
    const missing = await run(
      ['build'],
      withManifest({ ui: { file: 'dist/ui.js', css: 'ui.css' } }),
    );
    const outside = await run(
      ['build'],
      withManifest({ ui: { file: 'dist/ui.js', css: '../ui.css' } }),
    );

    expect(missing.code).toBe(1);
    expect(missing.err).toContain('ui.css');
    expect(outside.code).toBe(1);
    expect(outside.err).toContain('inside the plugin project');
  });
});

describe('paperstack', () => {
  it('shows how to call it when the command is unknown', async () => {
    const { code, err } = await run(['bild']);

    expect(code).toBe(2);
    expect(err).toBe(
      [
        'Usage: paperstack build',
        '       paperstack dev [--port <n>] [--mail-port <n>] [--fresh] [--verbose]',
      ].join('\n'),
    );
  });
});
