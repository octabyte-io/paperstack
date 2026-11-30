import { describe, expect, it } from 'vitest';

import { publishPackage, publishPublicPackages, type PublishSetup } from './publish-packages.ts';
import { releaseSteps } from './release-workflow.ts';

const name = '@octabyte-io/paperstack-api-client';

/** A stand-in npm registry that knows the given versions of the package (none: the package is not on npm). */
function registry(versions: readonly string[] | 'no package', status = 200) {
  const asked: Request[] = [];
  const fetch = (input: Request) => {
    asked.push(input);
    if (versions === 'no package') return Promise.resolve(new Response('{}', { status: 404 }));
    const body = JSON.stringify({
      name,
      versions: Object.fromEntries(versions.map((v) => [v, {}])),
    });
    return Promise.resolve(new Response(body, { status }));
  };
  return { fetch, asked };
}

function setup(overrides: Partial<PublishSetup>) {
  const commands: string[] = [];
  const said: string[] = [];
  const full: PublishSetup = {
    publish: true,
    name,
    version: '0.8.1',
    gitTags: ['v0.8.0', 'v0.8.1'],
    fetch: registry(['0.8.0']).fetch,
    run: (args) => commands.push(['pnpm', ...args].join(' ')),
    say: (line) => said.push(line),
    ...overrides,
  };
  return { full, commands, said };
}

describe('publishPackage', () => {
  it('publishes the version to npm with public access and its dist-tag when npm does not have it yet', async () => {
    const { full, commands } = setup({ version: '0.7.4', gitTags: ['v0.7.3', 'v0.7.4', 'v0.8.1'] });

    await publishPackage(full);

    expect(commands).toEqual([
      `pnpm --filter ${name} publish --access public --tag release-0.7 --no-git-checks`,
    ]);
  });

  it('asks the npm registry for the package by its scoped name', async () => {
    const { fetch, asked } = registry([]);
    const { full } = setup({ fetch });

    await publishPackage(full);

    expect(asked.map((request) => request.url)).toEqual([
      'https://registry.npmjs.org/@octabyte-io%2fpaperstack-api-client',
    ]);
  });

  it('skips quietly when npm already has the version, so a failed release can be run again', async () => {
    const { full, commands, said } = setup({ fetch: registry(['0.8.0', '0.8.1']).fetch });

    await publishPackage(full);

    expect(commands).toEqual([]);
    expect(said).toEqual([`npm already has ${name}@0.8.1; nothing to publish.`]);
  });

  it('only does a dry-run publish on a hand-started run, even when npm lacks the version', async () => {
    const { full, commands } = setup({ publish: false });

    await publishPackage(full);

    expect(commands).toEqual([
      `pnpm --filter ${name} publish --access public --tag latest --no-git-checks --dry-run`,
    ]);
  });

  it('still does the dry run on a hand-started run when npm already has the version', async () => {
    const { full, commands, said } = setup({ publish: false, fetch: registry(['0.8.1']).fetch });

    await publishPackage(full);

    expect(commands).toEqual([
      `pnpm --filter ${name} publish --access public --tag latest --no-git-checks --dry-run`,
    ]);
    expect(said).toContain(`npm already has ${name}@0.8.1; a release would skip publishing.`);
  });

  it('fails, pointing at the by-hand first publish, when the package is not on npm at all', async () => {
    const { full, commands } = setup({ fetch: registry('no package').fetch });

    await expect(publishPackage(full)).rejects.toThrow(
      `${name} is not on npm yet: publish its first version by hand (docs/releasing.md)`,
    );
    expect(commands).toEqual([]);
  });

  it('fails when the registry answers with an error, rather than guessing', async () => {
    const { full, commands } = setup({ fetch: registry([], 503).fetch });

    await expect(publishPackage(full)).rejects.toThrow('The npm registry answered 503');
    expect(commands).toEqual([]);
  });
});

/** A stand-in npm registry that has an older version of every package except those named in `unknown`. */
function registryOfMany(unknown: readonly string[] = []) {
  return (input: Request) => {
    const name = decodeURIComponent(new URL(input.url).pathname.slice(1));
    if (unknown.includes(name)) return Promise.resolve(new Response('{}', { status: 404 }));
    return Promise.resolve(new Response(JSON.stringify({ name, versions: { '0.0.1': {} } })));
  };
}

function publishingAll(unknown: readonly string[] = []) {
  const published: string[] = [];
  const base = {
    publish: true,
    gitTags: [],
    fetch: registryOfMany(unknown),
    run: (args: string[]) => published.push(args[1] ?? ''),
    say: () => undefined,
  };
  return { base, published };
}

describe('publishPublicPackages', () => {
  it('publishes the api client, the SDK, the dev package and last the scaffold', async () => {
    const { base, published } = publishingAll();

    await publishPublicPackages(base);

    expect(published).toEqual([
      '@octabyte-io/paperstack-api-client',
      '@octabyte-io/paperstack-plugin-sdk',
      '@octabyte-io/paperstack-plugin-dev',
      'create-paperstack-plugin',
    ]);
  });

  it('stops at a package npm has never seen, naming it, and publishes nothing after it', async () => {
    const { base, published } = publishingAll(['@octabyte-io/paperstack-plugin-dev']);

    await expect(publishPublicPackages(base)).rejects.toThrow(
      '@octabyte-io/paperstack-plugin-dev is not on npm yet: publish its first version by hand (docs/releasing.md)',
    );
    expect(published).toEqual([
      '@octabyte-io/paperstack-api-client',
      '@octabyte-io/paperstack-plugin-sdk',
    ]);
  });
});

describe('the release workflow', () => {
  const { needs, jobsOf, stepsOf, before, jobNeeds } = releaseSteps();

  it('publishes the npm packages last, after both images are pushed', () => {
    const publish = 'Publish the public packages to npm';
    const jobs = jobsOf(publish);

    for (const push of ['Push api image', 'Push web image'])
      expect(before(push, publish)).toBe(true);
    // The npm step is the last step of a job that needs every other job.
    expect(jobs).toHaveLength(1);
    for (const job of jobs) {
      expect(stepsOf(job).at(-1)).toBe(publish);
      for (const other of needs.keys()) if (other !== job) expect(jobNeeds(job, other)).toBe(true);
    }
    expect(
      before(
        'Attach compose.yaml, env.example and the third-party source archive to the release',
        'Publish the public packages to npm',
      ),
    ).toBe(true);
  });
});
