import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { create } from './test-create.js';

const firstCommit = 'git commit --message Created with create-paperstack-plugin';
const gitCommands = [
  'git rev-parse --is-inside-work-tree',
  'git init',
  'git add --all',
  firstCommit,
];

const npmAgent = 'npm/11.6.0 node/v24.7.0 linux x64 workspaces/false';

describe('create-paperstack-plugin finishes the project', () => {
  it('installs with npm, makes one first commit in the new folder, then prints the next steps', async () => {
    const { code, ran, out } = await create(['my-plugin', '--yes'], {
      variables: { npm_config_user_agent: npmAgent },
    });

    expect(code).toBe(0);
    expect(ran).toEqual(
      ['npm install', ...gitCommands].map((command) => ({ command, folder: 'my-plugin' })),
    );
    expect(out).toContain('Made a git project with the first commit.');
    expect(out.endsWith('Next:\n  cd my-plugin\n  npm run dev')).toBe(true);
  });

  it.each([
    ['pnpm/10.18.0 npm/? node/v24.7.0 linux x64', 'pnpm install', '  pnpm dev'],
    ['yarn/4.10.3 npm/? node/v24.7.0 linux x64', 'yarn install', '  yarn dev'],
    ['bun/1.3.0 npm/? node/v24.7.0 linux x64', 'npm install', '  npm run dev'],
    [undefined, 'npm install', '  npm run dev'],
  ])('started by %s, installs with %s and says to run%s', async (agent, install, dev) => {
    const { commands, out } = await create(['my-plugin', '--yes'], {
      variables: { npm_config_user_agent: agent },
    });

    expect(commands[0]).toBe(install);
    expect(out.endsWith(`  cd my-plugin\n${dev}`)).toBe(true);
  });

  it('keeps every file and still finishes when the install fails, saying what to run by hand', async () => {
    const { code, out, commands, workingFolder } = await create(['my-plugin', '--yes'], {
      answers: { 'npm install': 1 },
    });

    expect(code).toBe(0);
    expect(out).toContain('The install didn’t work. Run `npm install` in my-plugin.');
    expect(await readdir(join(workingFolder, 'my-plugin'))).toContain('manifest.json');
    expect(commands).toContain(firstCommit);
    expect(out.endsWith('  cd my-plugin\n  npm install\n  npm run dev')).toBe(true);
  });

  it('says to run the install in the tool that started it', async () => {
    const { out } = await create(['my-plugin', '--yes'], {
      variables: { npm_config_user_agent: 'pnpm/10.18.0 npm/? node/v24.7.0 linux x64' },
      answers: { 'pnpm install': 'missing' },
    });

    expect(out).toContain('The install didn’t work. Run `pnpm install` in my-plugin.');
  });

  it('runs neither the install nor git with --no-install --no-git', async () => {
    const { code, commands, out } = await create([
      'my-plugin',
      '--yes',
      '--no-install',
      '--no-git',
    ]);

    expect(code).toBe(0);
    expect(commands).toEqual([]);
    expect(out.endsWith('  cd my-plugin\n  npm install\n  npm run dev')).toBe(true);
  });

  it('skips only the install with --no-install', async () => {
    const { commands } = await create(['my-plugin', '--yes', '--no-install']);

    expect(commands).toEqual(gitCommands);
  });

  it('skips only git with --no-git', async () => {
    const { commands } = await create(['my-plugin', '--yes', '--no-git']);

    expect(commands).toEqual(['npm install']);
  });
});

describe('create-paperstack-plugin skips git with one line, and still succeeds,', () => {
  it('when git is missing', async () => {
    const { code, out, commands } = await create(['my-plugin', '--yes'], {
      answers: { git: 'missing' },
    });

    expect(code).toBe(0);
    expect(commands).toEqual(['npm install', 'git rev-parse --is-inside-work-tree']);
    expect(out).toContain('git isn’t installed, so no git project was made.');
  });

  it('when the folder is already inside a git work tree', async () => {
    const { code, out, commands } = await create(['my-plugin', '--yes'], {
      answers: { 'git rev-parse --is-inside-work-tree': { exitCode: 0, output: 'true\n' } },
    });

    expect(code).toBe(0);
    expect(commands).toEqual(['npm install', 'git rev-parse --is-inside-work-tree']);
    expect(out).toContain('No new git project was made: my-plugin is inside one already.');
  });

  it('when the commit fails, leaving the files uncommitted', async () => {
    const { code, out, workingFolder } = await create(['my-plugin', '--yes'], {
      answers: { [firstCommit]: 128 },
    });

    expect(code).toBe(0);
    expect(out).toContain(
      'git couldn’t make the first commit (does it know your name and email?), so the files are left uncommitted.',
    );
    expect(out).not.toContain('Made a git project');
    expect(await readdir(join(workingFolder, 'my-plugin'))).toContain('manifest.json');
  });
});
