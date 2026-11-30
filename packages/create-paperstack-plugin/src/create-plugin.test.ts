import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { create, newWorkingFolder, readJson } from './test-create.js';

/** This package's version, which is PaperStack's. */
const ownVersion = async () =>
  String((await readJson(fileURLToPath(new URL('../package.json', import.meta.url)))).version);

const scripted = ['--yes', '--no-install', '--no-git'];

describe('create-paperstack-plugin', () => {
  it('makes the folder it is given, naming the plugin after its last part', async () => {
    const { code, workingFolder } = await create(['./plugins/ocr-helper', ...scripted]);

    expect(code).toBe(0);
    const manifest = await readJson(join(workingFolder, 'plugins/ocr-helper/manifest.json'));
    expect(manifest.name).toBe('ocr-helper');
    expect(manifest.displayName).toBe('Ocr Helper');
  });

  it('names the plugin after the current folder for "."', async () => {
    const workingFolder = join(await newWorkingFolder(), 'my-notes');
    await mkdir(workingFolder);

    const { code } = await create(['.', ...scripted], { workingFolder });

    expect(code).toBe(0);
    const manifest = await readJson(join(workingFolder, 'manifest.json'));
    expect(manifest.name).toBe('my-notes');
    expect(manifest.displayName).toBe('My Notes');
  });

  it('takes the plugin name from --name and the display name from --display-name as given', async () => {
    const { code, workingFolder } = await create([
      'Notes Folder',
      '--name',
      'notes',
      '--display-name',
      'My notes, read aloud',
      ...scripted,
    ]);

    expect(code).toBe(0);
    const manifest = await readJson(join(workingFolder, 'Notes Folder/manifest.json'));
    expect(manifest.name).toBe('notes');
    expect(manifest.displayName).toBe('My notes, read aloud');
    expect((await readJson(join(workingFolder, 'Notes Folder/package.json'))).name).toBe('notes');
  });

  it('writes the whole starter project, and only it', async () => {
    const { workingFolder } = await create(['my-plugin', ...scripted]);

    const files = await readdir(join(workingFolder, 'my-plugin'), { recursive: true });
    expect(files.sort()).toEqual([
      '.gitignore',
      'README.md',
      'manifest.json',
      'package.json',
      'src',
      'src/calls.ts',
      'src/events.ts',
      'src/index.test.ts',
      'src/index.ts',
      'tsconfig.json',
    ]);
    expect(await readFile(join(workingFolder, 'my-plugin/.gitignore'), 'utf8')).toBe(
      'node_modules\nbuild\n.paperstack\n',
    );
    expect(await readFile(join(workingFolder, 'my-plugin/src/calls.ts'), 'utf8')).toContain(
      "'Hello from my-plugin'",
    );
  });

  it('pins the SDK and the dev package to its own version and works out the ranges from it', async () => {
    const { workingFolder } = await create(['my-plugin', ...scripted]);
    const version = await ownVersion();
    const [major, minor] = version.split('.').map(Number) as [number, number];
    // From 1.0 both ranges are this minor or any later one in the major; before, one minor only.
    const sdkRange = `^${String(major)}.${String(minor)}.0`;
    const paperstackRange =
      major === 0 ? `>=0.${String(minor)}.0 <0.${String(minor + 1)}.0` : sdkRange;

    expect(await readJson(join(workingFolder, 'my-plugin/package.json'))).toEqual({
      name: 'my-plugin',
      version: '0.1.0',
      private: true,
      license: 'UNLICENSED',
      type: 'module',
      scripts: {
        build: 'paperstack build',
        dev: 'paperstack dev',
        test: 'vitest run',
        typecheck: 'tsc --noEmit',
      },
      peerDependencies: { '@octabyte-io/paperstack-plugin-sdk': sdkRange },
      devDependencies: {
        '@octabyte-io/paperstack-plugin-dev': version,
        '@octabyte-io/paperstack-plugin-sdk': version,
        '@types/node': '^24',
        typescript: expect.stringMatching(/^\d+\.\d+\.\d+$/) as unknown,
        vitest: expect.stringMatching(/^\d+\.\d+\.\d+$/) as unknown,
      },
    });
    expect(await readJson(join(workingFolder, 'my-plugin/manifest.json'))).toEqual({
      $schema: './node_modules/@octabyte-io/paperstack-plugin-sdk/manifest.schema.json',
      name: 'my-plugin',
      version: '0.1.0',
      displayName: 'My Plugin',
      paperstack: paperstackRange,
      scopes: ['documents:read'],
      events: ['document.created'],
      calls: [{ key: 'hello', label: 'Say hello', kind: 'read' }],
      ui: { toolbar: [{ key: 'say-hello', label: 'Say hello', icon: 'hand', call: 'hello' }] },
    });
  });

  it('tells in the README how to run tests and what tests of plugin data need, at the SDK’s ranges', async () => {
    const { workingFolder } = await create(['my-plugin', ...scripted]);
    const sdk = await readJson(
      fileURLToPath(new URL('../../plugin-sdk/package.json', import.meta.url)),
    );
    const peers = sdk.peerDependencies as Record<string, string>;

    const readme = await readFile(join(workingFolder, 'my-plugin/README.md'), 'utf8');

    expect(readme).toContain('`npx vitest`');
    expect(readme).toContain('Jest');
    expect(readme).toContain('`node:test`');
    expect(readme).toContain(
      `npm install --save-dev "@electric-sql/pglite@${String(peers['@electric-sql/pglite'])}" "drizzle-orm@${String(peers['drizzle-orm'])}" "pg@${String(peers['pg'])}"`,
    );
    expect(readme).not.toMatch(/\{\{\w+\}\}/u);
  });

  it('starts the plugin unlicensed, with no LICENSE file, and tells in the README to choose one', async () => {
    const { workingFolder } = await create(['my-plugin', ...scripted]);
    const project = join(workingFolder, 'my-plugin');

    const files = await readdir(project);
    const readme = await readFile(join(project, 'README.md'), 'utf8');

    expect((await readJson(join(project, 'package.json'))).license).toBe('UNLICENSED');
    expect(files.filter((file) => /licen[cs]e/iu.test(file))).toEqual([]);
    expect(readme).toContain('## Choosing a license');
    expect(readme).toContain('Before you share the plugin, choose its license');
    expect(readme).toContain('add a `LICENSE` file');
    expect(readme).toContain('`"license": "MIT"`');
    expect(readme).toContain(
      `(https://github.com/octabyte-io/paperstack/blob/v${await ownVersion()}/docs/guide/licensing.md#plugins)`,
    );
  });

  it('links the README only to the guides at its own release tag, publishing and new versions included', async () => {
    const { workingFolder } = await create(['my-plugin', ...scripted]);
    const guides = `https://github.com/octabyte-io/paperstack/blob/v${await ownVersion()}/docs/guide/`;

    const readme = await readFile(join(workingFolder, 'my-plugin/README.md'), 'utf8');

    const links = [...readme.matchAll(/\]\((https:[^)]+)\)/gu)].map(([, address = '']) => address);
    const aboutPaperStack = links.filter((address) => !address.startsWith('https://vitest.dev'));
    expect(aboutPaperStack.filter((address) => !address.startsWith(guides))).toEqual([]);
    expect(aboutPaperStack).toEqual(
      expect.arrayContaining([
        `${guides}developer/publishing.md`,
        `${guides}developer/new-paperstack-versions.md`,
      ]),
    );
  });

  it('prints where it made the project and what to run next', async () => {
    const { code, out } = await create(['./plugins/ocr-helper', ...scripted]);

    expect(code).toBe(0);
    expect(out).toContain('Made the plugin ocr-helper in');
    expect(out).toContain('  cd ./plugins/ocr-helper\n  npm install\n  npm run dev');
  });
});

const quiet = ['--no-install', '--no-git'];

describe('create-paperstack-plugin with someone at the keyboard', () => {
  it('asks for the plugin name when no folder is given and makes that folder', async () => {
    const { code, err, workingFolder } = await create(quiet, { typed: ['ocr-helper', ''] });

    expect(code).toBe(0);
    expect(err.split('\n')[0]).toBe('Plugin name: ');
    const manifest = await readJson(join(workingFolder, 'ocr-helper/manifest.json'));
    expect(manifest.name).toBe('ocr-helper');
  });

  it('offers the title-cased name as the display name, which Enter keeps', async () => {
    const { code, err, workingFolder } = await create(['ocr-helper', ...quiet], { typed: [''] });

    expect(code).toBe(0);
    expect(err).toBe('Display name (Ocr Helper): ');
    const manifest = await readJson(join(workingFolder, 'ocr-helper/manifest.json'));
    expect(manifest.displayName).toBe('Ocr Helper');
  });

  it('uses the display name typed instead of the one offered', async () => {
    const { workingFolder } = await create(['ocr-helper', ...quiet], {
      typed: ['OCR, the helper'],
    });

    const manifest = await readJson(join(workingFolder, 'ocr-helper/manifest.json'));
    expect(manifest.displayName).toBe('OCR, the helper');
  });

  it('asks only for the plugin name and the display name, nothing about a license', async () => {
    const { code, err } = await create(quiet, { typed: ['ocr-helper', ''] });

    expect(code).toBe(0);
    expect(err).toBe('Plugin name: \nDisplay name (Ocr Helper): ');
  });

  it('asks nothing that a flag already answers', async () => {
    const { code, err } = await create(['ocr-helper', '--display-name', 'OCR helper', ...quiet], {
      typed: [],
    });

    expect(code).toBe(0);
    expect(err).toBe('');
  });

  it('on a name that breaks the rule, shows the rule and offers the fixed name, keeping the folder', async () => {
    const { code, err, workingFolder } = await create(['My_OCR', ...quiet], { typed: ['', ''] });

    expect(code).toBe(0);
    expect(err.split('\n')).toEqual([
      '"My_OCR" can’t be a plugin name. A plugin name is 2 to 40 lowercase letters, digits and single dashes, starting with a letter and not ending with a dash.',
      'Plugin name (my-ocr): ',
      'Display name (My Ocr): ',
    ]);
    const manifest = await readJson(join(workingFolder, 'My_OCR/manifest.json'));
    expect(manifest.name).toBe('my-ocr');
  });

  it('takes another name typed instead of the fixed one, asking again until it follows the rule', async () => {
    const { code, err, workingFolder } = await create(['My_OCR', ...quiet], {
      typed: ['Text Reader', 'text-reader', ''],
    });

    expect(code).toBe(0);
    expect(err).toContain('"Text Reader" can’t be a plugin name.');
    expect(err).toContain('Plugin name (text-reader): ');
    const manifest = await readJson(join(workingFolder, 'My_OCR/manifest.json'));
    expect(manifest.name).toBe('text-reader');
    expect(manifest.displayName).toBe('Text Reader');
  });

  it('asks for a plugin name, offering none, when no fixed name follows the rule', async () => {
    const { code, err, workingFolder } = await create(['42', ...quiet], {
      typed: ['', 'answer', ''],
    });

    expect(code).toBe(0);
    expect(err.split('\n').slice(1)).toEqual([
      'Plugin name: ',
      'Plugin name: ',
      'Display name (Answer): ',
    ]);
    expect((await readJson(join(workingFolder, '42/manifest.json'))).name).toBe('answer');
  });

  it('never asks about a --name that breaks the rule', async () => {
    const { code, err, workingFolder } = await create(['ocr', '--name', 'My_OCR', ...quiet], {
      typed: [],
    });

    expect(code).toBe(1);
    expect(err).toContain('Use --name my-ocr to name it my-ocr.');
    expect(await readdir(workingFolder)).toEqual([]);
  });

  it('never asks about a name that breaks the rule with --yes', async () => {
    const { code, err, workingFolder } = await create(['My_OCR', '--yes', ...quiet], {
      typed: [],
    });

    expect(code).toBe(1);
    expect(err).toContain('Use --name my-ocr to name it my-ocr.');
    expect(await readdir(workingFolder)).toEqual([]);
  });

  it('asks nothing when nobody is at the keyboard, taking every suggestion as --yes does', async () => {
    const { code, err, workingFolder } = await create(['ocr-helper', ...quiet]);

    expect(code).toBe(0);
    expect(err).toBe('');
    const manifest = await readJson(join(workingFolder, 'ocr-helper/manifest.json'));
    expect(manifest.displayName).toBe('Ocr Helper');
  });

  it('asks nothing with --yes', async () => {
    const { code, err } = await create(['ocr-helper', '--yes', ...quiet], { typed: [] });

    expect(code).toBe(0);
    expect(err).toBe('');
  });
});

describe('create-paperstack-plugin stops before writing anything', () => {
  it('on a Node older than 24', async () => {
    const { code, err, workingFolder } = await create(['my-plugin', ...scripted], {
      nodeVersion: '22.11.0',
    });

    expect(code).toBe(1);
    expect(err).toBe('PaperStack plugins need Node 24 or later; this is Node 22.11.0.');
    expect(await readdir(workingFolder)).toEqual([]);
  });

  it('on a Node older than 24 before reading the arguments, which its Node may not understand', async () => {
    const { code, err } = await create(['--no-such-flag', '--help'], { nodeVersion: '18.20.0' });

    expect(code).toBe(1);
    expect(err).toBe('PaperStack plugins need Node 24 or later; this is Node 18.20.0.');
  });

  it('in a folder that has anything in it', async () => {
    const workingFolder = await newWorkingFolder();
    await mkdir(join(workingFolder, 'my-plugin'));
    await writeFile(join(workingFolder, 'my-plugin/notes.txt'), 'mine\n');

    const { code, err } = await create(['my-plugin', ...scripted], { workingFolder });

    expect(code).toBe(1);
    expect(err).toBe('my-plugin isn’t empty. Choose a new folder or an empty one.');
    expect(await readdir(join(workingFolder, 'my-plugin'))).toEqual(['notes.txt']);
  });

  it('on a name that breaks the rule, giving the rule and the fixed name', async () => {
    const { code, err, workingFolder } = await create(['My_OCR', ...scripted]);

    expect(code).toBe(1);
    expect(err).toBe(
      [
        '"My_OCR" can’t be a plugin name. A plugin name is 2 to 40 lowercase letters, digits and single dashes, starting with a letter and not ending with a dash.',
        'Use --name my-ocr to name it my-ocr.',
      ].join('\n'),
    );
    expect(await readdir(workingFolder)).toEqual([]);
  });

  it('on a --name that breaks the rule', async () => {
    const { code, err, workingFolder } = await create([
      'ocr',
      '--name',
      'OCR helper!',
      ...scripted,
    ]);

    expect(code).toBe(1);
    expect(err).toContain('Use --name ocr-helper to name it ocr-helper.');
    expect(await readdir(workingFolder)).toEqual([]);
  });

  it('when no folder is given and nobody is there to ask, naming the missing answer', async () => {
    const { code, err, workingFolder } = await create(quiet);

    expect(code).toBe(1);
    expect(err.split('\n')).toEqual([
      'The plugin name is missing. Give the folder to make, such as: create-paperstack-plugin my-plugin',
      'Run create-paperstack-plugin --help to see every option.',
    ]);
    expect(await readdir(workingFolder)).toEqual([]);
  });

  it('when no folder is given with --yes, asking nothing', async () => {
    const { code, err } = await create(scripted, { typed: [] });

    expect(code).toBe(1);
    expect(err).toContain('The plugin name is missing.');
  });

  it('on an unknown option, showing how to call it', async () => {
    const { code, err } = await create(['my-plugin', '--force']);

    expect(code).toBe(2);
    expect(err).toContain("Unknown option '--force'");
    expect(err).toContain('Usage: create-paperstack-plugin [folder] [options]');
  });
});

describe('create-paperstack-plugin --help and --version', () => {
  it('shows every option', async () => {
    const { code, out } = await create(['--help']);

    expect(code).toBe(0);
    for (const option of [
      '--name',
      '--display-name',
      '--yes',
      '--no-install',
      '--no-git',
      '--version',
    ]) {
      expect(out).toContain(option);
    }
  });

  it('shows the PaperStack version it makes projects for', async () => {
    const { code, out } = await create(['--version']);

    expect(code).toBe(0);
    expect(out).toBe(await ownVersion());
  });
});
