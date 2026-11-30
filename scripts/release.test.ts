// Runs `pnpm release` for real against a throwaway repo with its own bare `origin` and a fake `gh` that
// records what it was asked to do, so nothing here can reach GitHub.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';

const releaseScript = fileURLToPath(new URL('release.ts', import.meta.url));

// Hooks run with GIT_DIR and friends set; they must not leak into the throwaway repos.
const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
);

let dir: string;
let clone: string;
let origin: string;
let env: NodeJS.ProcessEnv;

function run(cwd: string, command: string, ...args: string[]): string {
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function release(...args: string[]): { status: number | null; output: string } {
  const result = spawnSync(process.execPath, [releaseScript, ...args], {
    cwd: clone,
    env,
    encoding: 'utf8',
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

function write(path: string, text: string): void {
  mkdirSync(join(clone, path, '..'), { recursive: true });
  writeFileSync(join(clone, path), text);
}

const read = (path: string): string => readFileSync(join(clone, path), 'utf8');
const packageJson = (name: string, version: string): string =>
  `{\n  "name": "${name}",\n  "version": "${version}",\n  "private": true\n}\n`;
const compose = (version: string): string =>
  [
    'services:',
    '  api:',
    `    image: ghcr.io/octabyte-io/paperstack-api:${version}`,
    '  web:',
    `    image: ghcr.io/octabyte-io/paperstack-web:${version}`,
    '',
  ].join('\n');

/** The manifest of built-in plugin `name` (OCR, AI) at `version`; AI needs OCR at it or later. */
const builtInManifest = (name: string, version: string): string =>
  `{\n  "name": "${name}",\n  "version": "${version}",\n  "paperstack": "${version}",\n${
    name === 'ai' ? `  "requires": { "ocr": ">=${version}" },\n` : ''
  }  "scopes": []\n}\n`;

const upgradingPage = 'docs/guide/server/upgrading.md';
const howToAddAStep = ['<!--', '  How to add a step: one bullet here.', '-->'];
/** The Upgrading page with `nextRelease` (bullet lines) under Next release, above 0.1.0's section. */
const upgrading = (nextRelease: readonly string[]): string =>
  [
    '# Upgrading',
    '',
    '## Extra steps by version',
    '',
    'Newest first.',
    '',
    '### Next release',
    '',
    ...howToAddAStep,
    '',
    ...(nextRelease.length === 0 ? [] : [...nextRelease, '']),
    '### 0.1.0',
    '',
    'Nothing to do by hand.',
    '',
  ].join('\n');
const secretsKeyStep = [
  '- **Before you start:** add `SECRETS_KEY` to your `.env`',
  '  (see [The secrets key](security.md#the-secrets-key)).',
];

function commit(message: string): void {
  run(clone, 'git', 'add', '--all');
  run(clone, 'git', 'commit', '--quiet', '--message', message);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'paperstack-release-'));
  origin = join(dir, 'origin.git');
  clone = join(dir, 'clone');
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> "${dir}/gh-calls"\n[ "$1" = release ] && cat > "${dir}/gh-notes"\nexit 0\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  env = {
    ...cleanEnv,
    PATH: `${bin}:${process.env['PATH'] ?? ''}`,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_GLOBAL: '/dev/null',
  };
  run(dir, 'git', 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  run(dir, 'git', 'clone', '--quiet', origin, clone);

  write('package.json', packageJson('paperstack', '0.1.0'));
  write('apps/api/package.json', packageJson('@paperstack/api', '0.1.0'));
  write('apps/web/package.json', packageJson('@paperstack/web', '0.1.0'));
  write('packages/ui/package.json', packageJson('@paperstack/ui', '0.1.0'));
  // The public api client, published to npm: not private, but still carrying PaperStack's version.
  write(
    'packages/api-client/package.json',
    `{\n  "name": "@octabyte-io/paperstack-api-client",\n  "version": "0.1.0",\n  "publishConfig": {\n    "access": "public"\n  }\n}\n`,
  );
  // OCR and AI, built into the api image, are versioned with PaperStack and fit only that version.
  for (const name of ['ai', 'ocr']) {
    write(`plugins/${name}/package.json`, packageJson(`@paperstack/plugin-${name}`, '0.1.0'));
    write(`plugins/${name}/manifest.json`, builtInManifest(name, '0.1.0'));
  }
  // An example plugin keeps its own version.
  write('plugins/hello/package.json', packageJson('@paperstack/plugin-hello', '1.0.0'));
  write('compose.yaml', compose('0.1.0'));
  write(upgradingPage, upgrading(secretsKeyStep));
  commit('Release v0.1.0');
  run(clone, 'git', 'tag', '--annotate', 'v0.1.0', '--message', 'v0.1.0');
  write('README.md', 'Status page\n');
  commit('Status page shows the database');
  run(clone, 'git', 'push', '--quiet', '--follow-tags', 'origin', 'main');
});

describe('pnpm release', () => {
  it("bumps every package.json (the public api client too), OCR's and AI's versions and ranges, AI's need of OCR, and both image pins, commits, tags, pushes and drafts the GitHub Release", () => {
    const { status, output } = release('0.2.0');
    expect(output).toContain('v0.2.0');
    expect(status).toBe(0);

    for (const path of [
      'package.json',
      'apps/api/package.json',
      'apps/web/package.json',
      'packages/ui/package.json',
      'packages/api-client/package.json',
    ]) {
      expect(JSON.parse(read(path))).toMatchObject({ version: '0.2.0' });
    }
    expect(read('compose.yaml')).toBe(compose('0.2.0'));
    for (const name of ['ai', 'ocr']) {
      expect(JSON.parse(read(`plugins/${name}/package.json`))).toMatchObject({ version: '0.2.0' });
      expect(read(`plugins/${name}/manifest.json`)).toBe(builtInManifest(name, '0.2.0'));
    }
    expect(JSON.parse(read('plugins/hello/package.json'))).toMatchObject({ version: '1.0.0' });
    expect(run(clone, 'git', 'status', '--porcelain')).toBe('');

    expect(run(origin, 'git', 'log', '-1', '--format=%s', 'main')).toBe('Release v0.2.0');
    expect(run(origin, 'git', 'rev-parse', 'v0.2.0^{commit}')).toBe(
      run(origin, 'git', 'rev-parse', 'main'),
    );

    const ghCalls = readFileSync(join(dir, 'gh-calls'), 'utf8').trim().split('\n');
    expect(ghCalls.filter((call) => call.startsWith('release'))).toEqual([
      'release create v0.2.0 --verify-tag --draft --title v0.2.0 --notes-file -',
    ]);
    const notes = readFileSync(join(dir, 'gh-notes'), 'utf8');
    expect(notes).toContain('## Commits since v0.1.0');
    expect(notes).toContain('- Status page shows the database (');
    expect(notes).not.toContain('Release v0.1.0');
  });

  it('releases a prerelease x.y.z-rc.N as a GitHub prerelease, with notes since the last release, not the last rc', () => {
    expect(release('1.0.0-rc.1').status).toBe(0);
    write('README.md', 'Status page shows the queue\n');
    commit('Status page shows the queue');
    run(clone, 'git', 'push', '--quiet', 'origin', 'main');

    const { status, output } = release('v1.0.0-rc.2');
    expect(output).toContain('v1.0.0-rc.2');
    expect(status).toBe(0);
    expect(JSON.parse(read('package.json'))).toMatchObject({ version: '1.0.0-rc.2' });
    expect(read('compose.yaml')).toBe(compose('1.0.0-rc.2'));
    expect(read('plugins/ai/manifest.json')).toBe(builtInManifest('ai', '1.0.0-rc.2'));
    expect(run(origin, 'git', 'rev-parse', 'v1.0.0-rc.2^{commit}')).toBe(
      run(origin, 'git', 'rev-parse', 'main'),
    );

    const ghCalls = readFileSync(join(dir, 'gh-calls'), 'utf8').trim().split('\n');
    expect(ghCalls.filter((call) => call.startsWith('release'))).toEqual([
      'release create v1.0.0-rc.1 --verify-tag --draft --prerelease --title v1.0.0-rc.1 --notes-file -',
      'release create v1.0.0-rc.2 --verify-tag --draft --prerelease --title v1.0.0-rc.2 --notes-file -',
    ]);
    const notes = readFileSync(join(dir, 'gh-notes'), 'utf8');
    expect(notes).toContain('## Commits since v0.1.0');
    expect(notes).toContain('- Status page shows the database (');
    expect(notes).toContain('- Status page shows the queue (');
  });

  it('refuses a version that is neither x.y.z nor x.y.z-rc.N', () => {
    const { status, output } = release('1.0.0-beta.1');
    expect(status).toBe(1);
    expect(output).toContain('"1.0.0-beta.1" is not a release version like 1.2.3 or 1.2.3-rc.1');
  });

  it("renames the Upgrading page's Next release to the version, adds a fresh empty one above it, and commits the page in the release commit", () => {
    const { status } = release('0.2.0');
    expect(status).toBe(0);

    const expected = [
      '# Upgrading',
      '',
      '## Extra steps by version',
      '',
      'Newest first.',
      '',
      '### Next release',
      '',
      ...howToAddAStep,
      '',
      '### 0.2.0',
      '',
      ...secretsKeyStep,
      '',
      '### 0.1.0',
      '',
      'Nothing to do by hand.',
      '',
    ].join('\n');
    expect(read(upgradingPage)).toBe(expected);
    expect(run(origin, 'git', 'show', `v0.2.0:${upgradingPage}`)).toBe(expected.trimEnd());
    expect(run(clone, 'git', 'status', '--porcelain')).toBe('');
  });

  it('writes "Nothing to do by hand." under the version on the page and in the notes when Next release has no step', () => {
    write(upgradingPage, upgrading([]));
    commit('No steps');
    run(clone, 'git', 'push', '--quiet', 'origin', 'main');

    const { status } = release('0.2.0');
    expect(status).toBe(0);
    expect(read(upgradingPage)).toContain(
      `### Next release\n\n${howToAddAStep.join('\n')}\n\n### 0.2.0\n\nNothing to do by hand.\n\n### 0.1.0\n`,
    );
    expect(readFileSync(join(dir, 'gh-notes'), 'utf8')).toContain(
      '\nNothing to do by hand for 0.2.0.\n',
    );
  });

  it("drafts the notes' Upgrade steps from Next release, linking the page and the guide at the release tag", () => {
    const { status } = release('0.2.0');
    expect(status).toBe(0);
    const tree = 'https://github.com/octabyte-io/paperstack/blob/v0.2.0/docs/guide/server';
    expect(readFileSync(join(dir, 'gh-notes'), 'utf8')).toContain(
      [
        '## Upgrade steps',
        '',
        `Take a backup first, then upgrade as usual: see [Upgrading](${tree}/upgrading.md).`,
        '',
        'For 0.2.0:',
        '',
        '- **Before you start:** add `SECRETS_KEY` to your `.env`',
        `  (see [The secrets key](${tree}/security.md#the-secrets-key)).`,
        '',
        `Skipping versions? Also do the steps of every version in between, oldest first: [Extra steps by version](${tree}/upgrading.md#extra-steps-by-version).`,
        '',
        '## Commits since v0.1.0',
      ].join('\n'),
    );
  });

  it("leaves the Upgrading page's Next release for the final release on a release candidate, whose notes still list its steps", () => {
    const { status, output } = release('1.0.0-rc.1');
    expect(status).toBe(0);
    expect(output).not.toContain('Renames Next release');
    expect(read(upgradingPage)).toBe(upgrading(secretsKeyStep));
    expect(readFileSync(join(dir, 'gh-notes'), 'utf8')).toContain(
      'For 1.0.0-rc.1:\n\n- **Before you start:** add `SECRETS_KEY` to your `.env`\n',
    );

    expect(release('1.0.0').status).toBe(0);
    expect(read(upgradingPage)).toContain(
      `### Next release\n\n${howToAddAStep.join('\n')}\n\n### 1.0.0\n\n${secretsKeyStep.join('\n')}\n\n### 0.1.0\n`,
    );
  });

  it('refuses when the Upgrading page has no Next release heading', () => {
    write(upgradingPage, '# Upgrading\n');
    commit('Lost the heading');
    run(clone, 'git', 'push', '--quiet', 'origin', 'main');

    const { status, output } = release('0.2.0', '--dry-run');
    expect(status).not.toBe(0);
    expect(output).toContain(`${upgradingPage} has no "### Next release" heading`);
  });

  it('with --dry-run prints the plan and notes but changes, pushes and creates nothing', () => {
    const before = run(origin, 'git', 'rev-parse', 'main');
    const { status, output } = release('0.2.0', '--dry-run');
    expect(status).toBe(0);
    expect(output).toContain('apps/api/package.json');
    expect(output).toContain('- Status page shows the database (');
    expect(output).toContain(`Renames Next release to 0.2.0 in ${upgradingPage}:`);
    expect(output).toContain('+### 0.2.0');
    expect(read('compose.yaml')).toBe(compose('0.1.0'));
    expect(read(upgradingPage)).toBe(upgrading(secretsKeyStep));
    expect(run(clone, 'git', 'tag', '--list', 'v0.2.0')).toBe('');
    expect(run(origin, 'git', 'rev-parse', 'main')).toBe(before);
    expect(() => readFileSync(join(dir, 'gh-calls'))).toThrow();
  });

  it('drafts a line for each break recorded in the allowed-breaks file, leaving out false alarms', () => {
    write(
      'allowed-breaks.txt',
      '# Notes\nGET /api/v1/documents removed the required property `title`. Reason: moved.\nGET /api/v1/tags removed the success status `200`. Not a break, because it answers 201.\n',
    );
    commit('Allow a break');
    run(clone, 'git', 'push', '--quiet', 'origin', 'main');

    const { status, output } = release('0.2.0', '--dry-run');
    expect(status).toBe(0);
    expect(output).toContain(
      '## Changes that may break plugins or scripts\n\n- GET /api/v1/documents removed the required property `title`. Reason: moved.\n\n## Deprecated\n',
    );
    expect(output).not.toContain('Not a break');
  });

  it.each([
    ['a version that is not x.y.z', ['0.2'], 'is not a release version'],
    ['a version that is already tagged', ['0.1.0'], 'v0.1.0 already exists'],
    ['no version', [], 'Usage: pnpm release <version>'],
  ])('refuses %s', (_, args, message) => {
    const { status, output } = release(...args);
    expect(status).not.toBe(0);
    expect(output).toContain(message);
  });

  it('refuses to release uncommitted changes', () => {
    write('README.md', 'changed\n');
    const { status, output } = release('0.2.0');
    expect(status).not.toBe(0);
    expect(output).toContain('uncommitted changes');
    expect(read('compose.yaml')).toBe(compose('0.1.0'));
  });

  it('undoes the release commit and tag and creates no GitHub Release when the push fails', () => {
    const hook = join(origin, 'hooks', 'pre-receive');
    writeFileSync(hook, '#!/bin/sh\necho rejected by origin >&2\nexit 1\n');
    chmodSync(hook, 0o755);
    const head = run(clone, 'git', 'rev-parse', 'HEAD');

    const { status, output } = release('0.2.0');
    expect(status).not.toBe(0);
    expect(output).toContain('pushing failed, so nothing was released');
    expect(run(clone, 'git', 'rev-parse', 'HEAD')).toBe(head);
    expect(run(clone, 'git', 'tag', '--list', 'v0.2.0')).toBe('');
    expect(read('compose.yaml')).toBe(compose('0.1.0'));
    expect(readFileSync(join(dir, 'gh-calls'), 'utf8')).not.toContain('release create');
  });

  it('refuses when main is not the same as origin/main', () => {
    write('README.md', 'local only\n');
    commit('Not pushed yet');
    const { status, output } = release('0.2.0');
    expect(status).not.toBe(0);
    expect(output).toContain('main is not the same as origin/main');
  });
});
