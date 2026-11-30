// `pnpm third-party-source --repository <owner/name> --version <version> <image>...`: builds the
// release's third-party source archive (ADR 0155), `paperstack-<version>-third-party-source.tar.gz` in
// the current folder: the exact upstream source of every GPL, LGPL and MPL component the images'
// THIRD-PARTY-NOTICES.txt list (see third-party-source-plan.ts for where each comes from). Fails, writing
// nothing, when a copyleft component has no known source, when the notices point anywhere but this
// archive's release asset, or when a downloaded file does not match the checksum its recipe gives.
// Runs only in the release workflow, on the amd64 images already in the local Docker; the release
// attaches the archive next to compose.yaml and env.example.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { sourceArchiveAddress, sourceArchiveName } from '@paperstack/third-party-notices';
import { alpineSources } from './third-party-source-alpine.ts';
import { Refused } from './third-party-source-refused.ts';
import { sharpLibvipsSources } from './third-party-source-libvips.ts';
import { npmSources } from './third-party-source-npm.ts';
import { type ImageContents, thirdPartySourcePlan } from './third-party-source-plan.ts';

/** The output of `command` run, with no network, in `image` (its entrypoint replaced). */
function runIn(image: string, command: string[], options: string[] = []): string {
  const run = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--network',
      'none',
      ...options,
      '--entrypoint',
      command[0] ?? '',
      image,
      ...command.slice(1),
    ],
    { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  if (run.status !== 0)
    throw new Refused(`${image}: ${command.join(' ')} failed: ${run.stderr || String(run.error)}`);
  return run.stdout;
}

const read = (image: string, file: string) => runIn(image, ['cat', file]);

function contents(image: string): ImageContents {
  return {
    image,
    notices: read(image, '/app/THIRD-PARTY-NOTICES.txt'),
    installedPackages: read(image, '/lib/apk/db/installed'),
  };
}

async function main(): Promise<number> {
  const { values, positionals: images } = parseArgs({
    options: { repository: { type: 'string' }, version: { type: 'string' } },
    allowPositionals: true,
  });
  const { repository, version } = values;
  if (repository === undefined || version === undefined || images.length === 0) {
    console.error(
      'Usage: pnpm third-party-source --repository <owner/name> --version <version> <image>...',
    );
    return 2;
  }
  const [first = ''] = images;
  const plan = thirdPartySourcePlan(images.map(contents));
  const address = sourceArchiveAddress(repository, version);
  const problems = [
    ...plan.unknown.map(
      (component) =>
        `no known source for ${component}: add where its source comes from to scripts/third-party-source-plan.ts`,
    ),
    ...plan.addresses
      .filter((pointer) => pointer !== address)
      .map((pointer) => `the notices point to ${pointer}, not to this archive (${address})`),
  ];
  if (problems.length > 0) throw new Refused(problems.join('\n'));

  const work = mkdtempSync(join(tmpdir(), 'paperstack-third-party-source-'));
  try {
    const name = sourceArchiveName(version);
    const top = name.replace(/\.tar\.gz$/, '');
    const root = join(work, top);
    mkdirSync(root);
    const alpineRelease = read(first, '/etc/alpine-release').trim();
    const listed = [
      ...(await alpineSources(plan.alpine, join(root, 'alpine'), {
        alpineRelease,
        evaluate: (folder, script) =>
          runIn(first, ['sh', '-c', script], ['--user', '0', '--volume', `${folder}:/aports:ro`]),
      })),
      ...(await sharpLibvipsSources(plan.sharpLibvips, root)),
      ...(await npmSources(plan.npm, join(root, 'npm'))),
    ];
    writeFileSync(
      join(root, 'README.txt'),
      `${[
        `Third-party source of PaperStack ${version}`,
        `The exact upstream source of every GPL, LGPL and MPL component in the PaperStack ${version} Docker images, as their THIRD-PARTY-NOTICES.txt list them. Each folder below holds one component's recipe (the Alpine aport, or sharp-libvips' build scripts) and every file it builds from, or, for an npm package, the tarball its release published.`,
        ...listed,
      ].join('\n\n')}\n`,
    );
    const tar = spawnSync('tar', ['-czf', name, '-C', work, top], { stdio: 'inherit' });
    if (tar.status !== 0) throw new Refused(`tar failed (exit code ${String(tar.status)})`);
    console.log(`pnpm third-party-source: wrote ${name}`);
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    console.error(`pnpm third-party-source: ${error.message}`);
    process.exitCode = 1;
  }
}
