// A throwaway git repo for running `pnpm breaking-changes` for real in tests: sample files are committed at
// a `v*` tag as the last release, and others written to the working tree as this release. Its root
// `package.json` holds the version, as `pnpm release` sets it: 0.0.0 at first, then each release's.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const breakingChangesScript = fileURLToPath(new URL('breaking-changes.ts', import.meta.url));

// Hooks run with GIT_DIR and friends set; they must not leak into the throwaway repo.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

export interface ThrowawayRepo {
  git(...args: string[]): void;
  write(path: string, text: string): void;
  commit(message: string): void;
  /** Sets this release's version (`x.y.z`) in the root `package.json`, without committing it. */
  setVersion(version: string): void;
  /** Sets the version of the release `tag` (`vx.y.z`), commits everything written so far and tags it. */
  release(tag: string): void;
  /** Runs `pnpm breaking-changes` with `args` in the repo, answering its exit code and everything it printed. */
  breakingChanges(...args: string[]): { status: number | null; output: string };
}

/** A new repo with one first commit. */
export function throwawayRepo(): ThrowawayRepo {
  const folder = mkdtempSync(join(tmpdir(), 'paperstack-breaking-'));
  const git = (...args: string[]) => {
    const result = spawnSync('git', args, { cwd: folder, env, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  };
  const write = (path: string, text: string) => {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  const commit = (message: string) => {
    git('add', '--all');
    git('commit', '--quiet', '--allow-empty', '--message', message);
  };
  const setVersion = (version: string) => {
    write('package.json', `${JSON.stringify({ name: 'paperstack', version }, null, 2)}\n`);
  };
  git('init', '--quiet', '--initial-branch=main');
  write('README.md', 'PaperStack\n');
  setVersion('0.0.0');
  commit('First commit');
  return {
    git,
    write,
    commit,
    setVersion,
    release(tag) {
      setVersion(tag.replace(/^v/, ''));
      commit(`Release ${tag}`);
      git('tag', '--annotate', tag, '--message', tag);
    },
    breakingChanges(...args) {
      const result = spawnSync(process.execPath, [breakingChangesScript, ...args], {
        cwd: folder,
        env,
        encoding: 'utf8',
      });
      return { status: result.status, output: result.stdout + result.stderr };
    },
  };
}
