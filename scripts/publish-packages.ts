// `node scripts/publish-packages.ts [--dry-run]`: the release workflow's last step, after the images are pushed.
// Publishes the public packages, the api client (packages/api-client), the Plugin SDK (packages/plugin-sdk), the
// dev package (packages/plugin-dev) and last the scaffold (packages/create-paperstack-plugin), to npm
// at PaperStack's version with `pnpm publish --access public`, logged in through npm trusted publishing (GitHub's
// short-lived OIDC token, so no npm token is stored anywhere; ADR 0043). Their dist-tag comes from the same rule
// as the image tags (`npmDistTag`). When npm already has a version it skips quietly, so a failed release is fixed
// by running the workflow again; versions are never unpublished.
// `--dry-run` (a hand-started run) only runs `pnpm publish --dry-run`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { gitVersionTags, npmDistTag } from './image-tags.ts';

const registry = 'https://registry.npmjs.org';

export interface PublishSetup {
  /** False on a hand-started run: only a dry-run publish. */
  readonly publish: boolean;
  readonly name: string;
  readonly version: string;
  readonly gitTags: readonly string[];
  readonly fetch: (request: Request) => Promise<Response>;
  /** Runs pnpm with these arguments, failing when it fails. */
  readonly run: (args: string[]) => void;
  readonly say: (line: string) => void;
}

/** The versions npm has of the package, or `undefined` when the package is not on npm at all. */
async function versionsOnNpm(setup: PublishSetup): Promise<string[] | undefined> {
  const address = `${registry}/${setup.name.replace('/', '%2f')}`;
  // The short form of the package's page, which still lists every version.
  const answer = await setup.fetch(
    new Request(address, { headers: { accept: 'application/vnd.npm.install-v1+json' } }),
  );
  if (answer.status === 404) return undefined;
  if (!answer.ok)
    throw new Error(`The npm registry answered ${String(answer.status)} for ${address}`);
  const page = (await answer.json()) as { versions?: Record<string, unknown> };
  return Object.keys(page.versions ?? {});
}

/** Publishes the package `setup` names, unless npm already has its version. */
export async function publishPackage(setup: PublishSetup): Promise<void> {
  const { name, version } = setup;
  const versions = await versionsOnNpm(setup);
  const onNpm = versions?.includes(version) ?? false;
  if (setup.publish) {
    if (versions === undefined) {
      throw new Error(
        `${name} is not on npm yet: publish its first version by hand (docs/releasing.md)`,
      );
    }
    if (onNpm) {
      setup.say(`npm already has ${name}@${version}; nothing to publish.`);
      return;
    }
  } else if (onNpm) {
    setup.say(`npm already has ${name}@${version}; a release would skip publishing.`);
  }
  const tag = npmDistTag(version, setup.gitTags);
  setup.say(
    `${setup.publish ? 'Publishing' : 'Dry run: publishing'} ${name}@${version} under the dist-tag ${tag}`,
  );
  // The release job checks out a tag, not a branch, so pnpm's branch and clean-tree checks don't apply.
  const args = ['--filter', name, 'publish', '--access', 'public', '--tag', tag, '--no-git-checks'];
  setup.run(setup.publish ? args : [...args, '--dry-run']);
}

/**
 * The public packages, in the order they are published: each after the packages it depends on, and the scaffold
 * last, so nobody can run a scaffold whose SDK or dev package version isn't on npm yet (ADR 0095).
 */
export const publicPackages = [
  'packages/api-client',
  'packages/plugin-sdk',
  'packages/plugin-dev',
  'packages/create-paperstack-plugin',
];

/** Publishes every public package at its own version, in order, stopping at the first that fails. */
export async function publishPublicPackages(
  setup: Omit<PublishSetup, 'name' | 'version'>,
): Promise<void> {
  for (const folder of publicPackages) {
    const manifest = JSON.parse(
      readFileSync(new URL(`../${folder}/package.json`, import.meta.url), 'utf8'),
    ) as { name: string; version: string };
    await publishPackage({ ...setup, name: manifest.name, version: manifest.version });
  }
}

if (import.meta.main) {
  await publishPublicPackages({
    publish: !process.argv.slice(2).includes('--dry-run'),
    gitTags: gitVersionTags(),
    fetch: (request) => fetch(request),
    run: (args) => execFileSync('pnpm', args, { stdio: 'inherit' }),
    say: (line) => {
      console.log(line);
    },
  });
}
