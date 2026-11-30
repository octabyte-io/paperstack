// The developer commands are a promise: every call below, with its flags, keeps being accepted for
// all of a major, and `paperstack build` and `paperstack dev` keep reading the same project files.
// What the commands print and the files the scaffold writes are not part of it. A call that stops
// being accepted is a break: put it back, or, when the major goes up, take it off this list.
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runPaperstackCommand } from './paperstack.js';
import { recordingDocker } from './test-docker.js';
import { helloUIProject, removeProject, writeProject } from './test-projects.js';

// Whether a port on this computer is free is no part of the promise, so `paperstack dev` finds
// every port free here, its default ones included.
vi.mock(import('node:net'), async (importOriginal) => {
  const net = await importOriginal();
  const freePort = () => {
    const server = {
      once: () => server,
      listen: (_port: number, _host: string, listening: () => void) => {
        listening();
        return server;
      },
      close: (closed: () => void) => {
        closed();
        return server;
      },
    };
    return server;
  };
  return { ...net, createServer: freePort as unknown as typeof net.createServer };
});

/** A project file `paperstack build` and `paperstack dev` read. */
type ProjectFile = 'manifest.json' | 'src/index.ts' | 'src/ui.tsx' | 'migrations/';

const projectFiles: readonly ProjectFile[] = [
  'manifest.json',
  'src/index.ts',
  'src/ui.tsx',
  'migrations/',
];

/** Every frozen call of `paperstack`, with the project files it reads. */
const paperstackCalls: readonly { call: string; reads: readonly ProjectFile[] }[] = [
  { call: 'paperstack build', reads: projectFiles },
  { call: 'paperstack dev', reads: projectFiles },
  { call: 'paperstack dev --port 3001', reads: projectFiles },
  { call: 'paperstack dev --mail-port 8026', reads: projectFiles },
  { call: 'paperstack dev --fresh', reads: projectFiles },
  { call: 'paperstack dev --verbose', reads: projectFiles },
  {
    call: 'paperstack dev --port 3001 --mail-port 8026 --fresh --verbose',
    reads: projectFiles,
  },
];

/**
 * Every frozen call of `create-paperstack-plugin` (`npx create-paperstack-plugin …` and
 * `npm create paperstack-plugin …` both run it). It reads no project files: it writes them.
 */
const scaffoldCalls: readonly string[] = [
  'create-paperstack-plugin my-plugin',
  'create-paperstack-plugin .',
  'create-paperstack-plugin --name my-plugin',
  'create-paperstack-plugin my-folder --name my-plugin',
  'create-paperstack-plugin my-plugin --display-name Mine',
  'create-paperstack-plugin my-plugin --yes',
  'create-paperstack-plugin my-plugin -y',
  'create-paperstack-plugin my-plugin --no-install',
  'create-paperstack-plugin my-plugin --no-git',
  'create-paperstack-plugin my-folder --name my-plugin --display-name Mine --yes --no-install --no-git',
  'create-paperstack-plugin --help',
  'create-paperstack-plugin --version',
];

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map(removeProject));
});

/** A plugin project with every file the commands read, each holding something to find in the build. */
function project() {
  return {
    ...helloUIProject(),
    'src/index.ts': [
      "import { definePlugin } from '@octabyte-io/paperstack-plugin-sdk';",
      '',
      "export default definePlugin({ said: 'read from src/index.ts' });",
      '',
    ].join('\n'),
    'migrations/0001_notes.sql': 'CREATE TABLE notes (id text);\n',
  };
}

/** How the built folder shows that each project file was read. */
const readProof: Record<
  ProjectFile,
  (built: string, files: Record<string, string>) => Promise<void>
> = {
  'manifest.json': async (built, files) => {
    expect(JSON.parse(await readFile(join(built, 'manifest.json'), 'utf8'))).toEqual(
      JSON.parse(files['manifest.json'] ?? ''),
    );
  },
  'src/index.ts': async (built) => {
    expect(await readFile(join(built, 'dist/index.js'), 'utf8')).toContain(
      'read from src/index.ts',
    );
  },
  'src/ui.tsx': async (built) => {
    expect(await readFile(join(built, 'dist/ui.js'), 'utf8')).toContain('ui-mood');
  },
  'migrations/': async (built) => {
    expect(await readFile(join(built, 'migrations/0001_notes.sql'), 'utf8')).toBe(
      'CREATE TABLE notes (id text);\n',
    );
  },
};

describe('the frozen calls of paperstack', () => {
  it.each(paperstackCalls)('$call', async ({ call, reads }) => {
    const files = project();
    const folder = await writeProject(files);
    folders.push(folder);
    const err: string[] = [];
    // Ctrl+C is already pressed, so `paperstack dev` builds, starts and stops at once.
    const ctrlC = new AbortController();
    ctrlC.abort();

    const code = await runPaperstackCommand(
      call.split(' ').slice(1),
      {},
      { out: () => undefined, err: (line) => err.push(line) },
      { folder, docker: recordingDocker().docker, stop: ctrlC.signal },
    );

    expect(code, `"${call}" is no longer accepted:\n${err.join('\n')}`).toBe(0);
    for (const file of reads) {
      await readProof[file](join(folder, 'build/hello'), files).catch((error: unknown) => {
        throw new Error(`"${call}" no longer reads ${file}: ${String(error)}`);
      });
    }
  });
});

/** The scaffold's command, as its package's `bin` names it. */
async function scaffoldCommand(): Promise<string> {
  const packageFile = fileURLToPath(import.meta.resolve('create-paperstack-plugin/package.json'));
  const { bin } = JSON.parse(await readFile(packageFile, 'utf8')) as {
    bin: Record<string, string>;
  };
  return join(dirname(packageFile), bin['create-paperstack-plugin'] ?? '');
}

/** A folder of stand-ins for npm and git that do nothing, so the scaffold's install and commit run nowhere. */
async function standIns(folder: string): Promise<string> {
  const bin = join(folder, 'stand-ins');
  await mkdir(bin);
  for (const program of ['npm', 'git']) {
    await writeFile(join(bin, program), '#!/bin/sh\nexit 0\n');
    await chmod(join(bin, program), 0o755);
  }
  return bin;
}

describe('the frozen calls of create-paperstack-plugin', () => {
  it.each(scaffoldCalls)('%s', async (call) => {
    const folder = await mkdtemp(join(tmpdir(), 'frozen-calls-'));
    folders.push(folder);
    const workingFolder = join(folder, 'work');
    await mkdir(workingFolder);
    const command = await scaffoldCommand();
    const path = `${await standIns(folder)}${delimiter}${process.env.PATH ?? ''}`;

    const { code, stderr } = await new Promise<{ code: number; stderr: string }>((resolve) => {
      execFile(
        process.execPath,
        [command, ...call.split(' ').slice(1)],
        {
          cwd: workingFolder,
          env: { ...process.env, PATH: path, npm_config_user_agent: 'npm/11.6.0 node/v24.7.0' },
        },
        (error, _stdout, stderr) => {
          resolve({ code: error === null ? 0 : Number(error.code ?? 1), stderr });
        },
      );
    });

    expect(code, `"${call}" is no longer accepted:\n${stderr}`).toBe(0);
  });
});
