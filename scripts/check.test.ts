import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  checkTasks,
  containerScript,
  copyCommand,
  dockerRunArgs,
  runsInContainer,
  turboArgs,
} from './check.ts';

describe('pnpm check', () => {
  it('runs straight on Linux, and in a Linux container on macOS or when asked', () => {
    expect(runsInContainer('linux', [])).toBe(false);
    expect(runsInContainer('darwin', [])).toBe(true);
    expect(runsInContainer('linux', ['--in-container'])).toBe(true);
  });

  it('runs every check as one turbo run, one task at a time only in the container', () => {
    expect(turboArgs(false)).toEqual(['turbo', 'run', ...checkTasks, '--continue']);
    expect(turboArgs(true)).toEqual([
      'turbo',
      'run',
      ...checkTasks,
      '--continue',
      '--concurrency=1',
    ]);
    expect(checkTasks).toEqual(
      expect.arrayContaining(['format:check', 'lint', 'typecheck', 'test']),
    );
  });

  it('gives the container the working tree read-only, this computer’s Docker and 2 Vitest workers', () => {
    const args = dockerRunArgs(
      '/Users/jane/paperstack',
      '/private/var/folders/T/paperstack-check-1',
    );

    expect(args).toEqual(expect.arrayContaining(['/Users/jane/paperstack:/src:ro']));
    expect(args).toEqual(expect.arrayContaining(['/var/run/docker.sock:/var/run/docker.sock']));
    expect(args).toEqual(expect.arrayContaining(['VITEST_MAX_WORKERS=2']));
    // Its temporary folder is one of this computer's, at the same path, so a test's own container can mount it.
    expect(args).toEqual(
      expect.arrayContaining([
        '/private/var/folders/T/paperstack-check-1:/private/var/folders/T/paperstack-check-1',
        'TMPDIR=/private/var/folders/T/paperstack-check-1',
      ]),
    );
    expect(args.at(-1)).toBe(containerScript());
    expect(containerScript()).toContain('pnpm install --frozen-lockfile');
    expect(containerScript()).toMatch(/\npnpm turbo run .* --concurrency=1$/);
  });

  describe('the copy of the working tree the container checks', () => {
    const folders: string[] = [];
    afterEach(() => {
      for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
    });

    it('holds the tracked and new files and the git folder, never ignored or deleted ones', () => {
      const repo = mkdtempSync(join(tmpdir(), 'check-src-'));
      const copy = join(mkdtempSync(join(tmpdir(), 'check-copy-')), 'work');
      folders.push(repo, join(copy, '..'));
      const git = (...args: string[]) => execFileSync('git', args, { cwd: repo });
      git('init', '-q');
      writeFileSync(join(repo, '.gitignore'), 'node_modules/\n');
      writeFileSync(join(repo, 'kept.ts'), 'committed, then changed');
      writeFileSync(join(repo, 'gone.ts'), 'committed, then deleted');
      git('add', '.');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'start');
      writeFileSync(join(repo, 'kept.ts'), 'changed, not committed');
      rmSync(join(repo, 'gone.ts'));
      writeFileSync(join(repo, 'new file.ts'), 'not added yet');
      mkdirSync(join(repo, 'node_modules'));
      writeFileSync(join(repo, 'node_modules/native.node'), 'a macOS build');

      execFileSync('sh', ['-c', copyCommand(repo, copy)]);

      expect(readFileSync(join(copy, 'kept.ts'), 'utf8')).toBe('changed, not committed');
      expect(readFileSync(join(copy, 'new file.ts'), 'utf8')).toBe('not added yet');
      expect(existsSync(join(copy, '.git/HEAD'))).toBe(true);
      expect(existsSync(join(copy, 'gone.ts'))).toBe(false);
      expect(existsSync(join(copy, 'node_modules'))).toBe(false);
    });
  });
});
