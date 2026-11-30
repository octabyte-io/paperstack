// Small plugin projects for the tests, written to a temporary folder. Each has stand-ins for the
// libraries it uses in its own `node_modules`, so it type-checks and bundles without an install.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { devPackageVersion } from './package-version.js';

/** A project's files, by their path inside it. */
export type ProjectFiles = Record<string, string>;

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** A library's `package.json`, `index.js` and `index.d.ts`, plus a sub-entry when `sub` is given. */
function library(
  name: string,
  code: string,
  types: string,
  sub?: string,
  version = '1.0.0',
): ProjectFiles {
  const root = `node_modules/${name}`;
  const exports: Record<string, unknown> = {
    '.': { types: './index.d.ts', default: './index.js' },
  };
  const files: ProjectFiles = {
    [`${root}/index.js`]: code,
    [`${root}/index.d.ts`]: types,
  };
  if (sub !== undefined) {
    exports[`./${sub}`] = { types: `./${sub}.d.ts`, default: `./${sub}.js` };
    files[`${root}/${sub}.js`] = code;
    files[`${root}/${sub}.d.ts`] = types;
  }
  files[`${root}/package.json`] = json({ name, version, type: 'module', exports });
  return files;
}

const definePluginTypes = 'export declare function definePlugin<T>(plugin: T): T;\n';

/** The files of a working plugin project named `hello` that uses the SDK, `drizzle-orm` and a library of its own. */
export function helloProject(): ProjectFiles {
  return {
    'package.json': json({
      name: 'hello-plugin',
      version: '1.2.3',
      private: true,
      type: 'module',
      scripts: { build: 'paperstack build' },
      dependencies: { 'shout-words': '1.0.0' },
      devDependencies: { '@octabyte-io/paperstack-plugin-sdk': devPackageVersion },
    }),
    'manifest.json': json({ name: 'hello', version: '1.2.3', displayName: 'Hello' }),
    'tsconfig.json': json({
      compilerOptions: {
        target: 'es2024',
        module: 'nodenext',
        moduleResolution: 'nodenext',
        strict: true,
        skipLibCheck: true,
        noEmit: true,
        types: [],
      },
      include: ['src'],
    }),
    'src/index.ts': [
      "import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';",
      "import { column } from '@octabyte-io/paperstack-plugin-sdk/data';",
      "import { sql } from 'drizzle-orm';",
      "import { greeting } from './greeting.js';",
      '',
      'export default definePlugin({ greeting, column, sql });',
      '',
    ].join('\n'),
    'src/greeting.ts': [
      "import { shout } from 'shout-words';",
      '',
      "export const greeting: string = shout('hello');",
      '',
    ].join('\n'),
    ...library(
      '@octabyte-io/paperstack-plugin-sdk',
      'export function definePlugin(plugin) { return plugin; }\nexport const column = 1;\n',
      `${definePluginTypes}export declare const column: number;\n`,
      'data',
      devPackageVersion,
    ),
    ...library('drizzle-orm', 'export const sql = 1;\n', 'export declare const sql: number;\n'),
    ...library(
      'shout-words',
      "export function shout(word) { return word.toUpperCase() + '!-shouted'; }\n",
      'export declare function shout(word: string): string;\n',
    ),
  };
}

const sdkFolder = 'node_modules/@octabyte-io/paperstack-plugin-sdk';

/**
 * {@link helloProject} with a plugin UI file `src/ui.tsx` named in the manifest, plus type-only
 * stand-ins for React and the SDK's `/ui` entry: neither has code, as the UI build must read both
 * from the page's shared object.
 */
export function helloUIProject(): ProjectFiles {
  const files = helloProject();
  const sdkPackage = JSON.parse(files[`${sdkFolder}/package.json`] ?? '{}') as {
    exports: Record<string, unknown>;
  };
  sdkPackage.exports['./ui'] = { types: './ui.d.ts' };
  return {
    ...files,
    'manifest.json': json({
      name: 'hello',
      version: '1.2.3',
      displayName: 'Hello',
      ui: { file: 'dist/ui.js' },
    }),
    'src/ui.tsx': [
      "import { useState } from 'react';",
      "import { defineUI, Pill } from '@octabyte-io/paperstack-plugin-sdk/ui';",
      "import { mood } from './mood.js';",
      '',
      'function Notes({ name }: { name: string }) {',
      '  const [note] = useState(mood);',
      '  return (',
      '    <Pill>',
      '      {note} for {name}',
      '    </Pill>',
      '  );',
      '}',
      '',
      'export default defineUI({ sections: { notes: Notes } });',
      '',
    ].join('\n'),
    'src/mood.ts': "export const mood: string = 'ui-mood';\n",
    [`${sdkFolder}/package.json`]: json(sdkPackage),
    [`${sdkFolder}/ui.d.ts`]: [
      'export declare function defineUI<T>(ui: T): T;',
      'export declare function Pill(props: { children?: unknown }): unknown;',
      '',
    ].join('\n'),
    'node_modules/@types/react/package.json': json({
      name: '@types/react',
      version: '19.0.0',
      types: 'index.d.ts',
      exports: {
        '.': { types: './index.d.ts' },
        './jsx-runtime': { types: './jsx-runtime.d.ts' },
      },
    }),
    'node_modules/@types/react/index.d.ts':
      'export declare function useState<T>(value: T): [T, (value: T) => void];\n',
    'node_modules/@types/react/jsx-runtime.d.ts': [
      'export declare function jsx(type: unknown, props: unknown): unknown;',
      'export declare function jsxs(type: unknown, props: unknown): unknown;',
      'export declare namespace JSX {',
      '  type Element = unknown;',
      '  interface IntrinsicElements { [name: string]: Record<string, unknown> }',
      '  interface ElementChildrenAttribute { children: unknown }',
      '}',
      '',
    ].join('\n'),
  };
}

/** Writes `files` into a new temporary folder and answers its path. */
export async function writeProject(files: ProjectFiles): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'paperstack-plugin-'));
  await changeProject(folder, files);
  return folder;
}

/** Writes `files` into the project at `folder`, over any already there. */
export async function changeProject(folder: string, files: ProjectFiles): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), content);
  }
}

/** Deletes a project written by {@link writeProject}. */
export async function removeProject(folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true });
}
