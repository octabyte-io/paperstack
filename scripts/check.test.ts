import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  checkParts,
  checkTasks,
  containerConcurrency,
  containerScript,
  copyCommand,
  dockerRunArgs,
  partTurboArgs,
  runsInContainer,
  slowTestParts,
  turboArgs,
} from './check.ts';
import { releaseSteps } from './release-workflow.ts';

describe('pnpm check', () => {
  it('runs straight on Linux, and in a Linux container on macOS or when asked', () => {
    expect(runsInContainer('linux', [])).toBe(false);
    expect(runsInContainer('darwin', [])).toBe(true);
    expect(runsInContainer('linux', ['--in-container'])).toBe(true);
  });

  it('runs every check as one turbo run, as many tasks at once as asked only in the container', () => {
    expect(turboArgs()).toEqual(['turbo', 'run', ...checkTasks, '--continue']);
    expect(turboArgs(3)).toEqual(['turbo', 'run', ...checkTasks, '--continue', '--concurrency=3']);
    expect(checkTasks).toEqual(
      expect.arrayContaining(['format:check', 'lint', 'typecheck', 'test']),
    );
  });

  it('runs one task in the container per 4 GiB of Docker memory, at most one per 2 CPUs and at least one', () => {
    const gib = 1024 ** 3;

    expect(containerConcurrency(8 * gib, 10)).toBe(2);
    expect(containerConcurrency(7.7 * gib, 10)).toBe(1);
    expect(containerConcurrency(24 * gib, 10)).toBe(5);
    expect(containerConcurrency(64 * gib, 4)).toBe(2);
    expect(containerConcurrency(2 * gib, 1)).toBe(1);
    // `docker info` failed: nothing known, so one at a time.
    expect(containerConcurrency(0, 0)).toBe(1);
  });

  describe('its parts, run side by side by the release workflow', () => {
    it('together run every check exactly once', () => {
      const slow = Object.values(slowTestParts);

      expect(checkParts.static).toEqual(checkTasks.filter((task) => task !== 'test'));
      expect(checkParts.tests).toEqual(['test', ...slow.map((name) => `--filter=!${name}`)]);
      for (const [part, name] of Object.entries(slowTestParts))
        expect(checkParts[part]).toEqual(['test', `--filter=${name}`]);
      expect(Object.keys(checkParts)).toEqual(['static', 'tests', ...Object.keys(slowTestParts)]);
    });

    it('cuts a slow package’s tests into Vitest shards', () => {
      expect(partTurboArgs('static')).toEqual(['turbo', 'run', ...checkParts.static, '--continue']);
      expect(partTurboArgs('api-tests', '2/6')).toEqual([
        'turbo',
        'run',
        'test',
        '--filter=@paperstack/api',
        '--continue',
        '--',
        '--shard=2/6',
      ]);
    });

    it('all run on GitHub, for pull requests and the release, each slow part in every one of its shards', () => {
      const workflow = readFileSync(
        new URL('../.github/workflows/checks.yml', import.meta.url),
        'utf8',
      );
      const { needs } = releaseSteps();
      const release = readFileSync(
        new URL('../.github/workflows/release.yml', import.meta.url),
        'utf8',
      );

      expect(release).toMatch(
        /^ {2}check:\n {4}name: Check\n {4}uses: \.\/\.github\/workflows\/checks\.yml$/m,
      );
      expect(needs.get('push')).toContain('check');
      expect(workflow).toMatch(
        /^on:\n {2}pull_request: \{\}\n {2}workflow_dispatch: \{\}\n {2}workflow_call: \{\}$/m,
      );
      const entries = workflow.matchAll(
        /^ {10}- (?:part: (?<whole>\S+)|\{ part: (?<part>\S+), shard: (?<shard>\d+\/(?<of>\d+)) \})$/gm,
      );
      const shards = new Map<string, string[]>();
      const totals = new Map<string, string>();
      for (const { groups = {} } of entries) {
        const part = groups.whole ?? groups.part ?? '';
        shards.set(part, [...(shards.get(part) ?? []), groups.shard ?? 'whole']);
        if (groups.of !== undefined) totals.set(part, groups.of);
      }

      expect([...shards.keys()].toSorted()).toEqual(Object.keys(checkParts).toSorted());
      for (const [part, list] of shards) {
        const total = Number(totals.get(part) ?? '0');
        const expected = Array.from(
          { length: total },
          (_, at) => `${String(at + 1)}/${String(total)}`,
        );
        expect(list, part).toEqual(part in slowTestParts ? expected : ['whole']);
      }
    });

    it('refuses an unknown part, a bad shard and a shard of more than one package', () => {
      expect(() => partTurboArgs('lint')).toThrow('No check part "lint"');
      for (const shard of ['3/2', '0/2', '1', 'a/b'])
        expect(() => partTurboArgs('web-tests', shard)).toThrow(`Bad shard "${shard}"`);
      expect(() => partTurboArgs('tests', '1/2')).toThrow('Only api-tests');
    });
  });

  it('gives the container the working tree read-only, this computer’s Docker and 2 Vitest workers', () => {
    const args = dockerRunArgs(
      '/Users/jane/paperstack',
      '/private/var/folders/T/paperstack-check-1',
      2,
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
    expect(args.at(-1)).toBe(containerScript(2));
    expect(containerScript(2)).toContain('pnpm install --frozen-lockfile');
    expect(containerScript(2)).toMatch(/\npnpm turbo run .* --concurrency=2$/);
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
