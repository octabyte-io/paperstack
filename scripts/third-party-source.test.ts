import { describe, expect, it } from 'vitest';

import { sourceArchiveAddress, sourceArchiveName } from '@paperstack/third-party-notices';

import { releaseSteps } from './release-workflow.ts';

describe('the release workflow', () => {
  const { steps, at } = releaseSteps();
  const build = 'Third-party source archive';
  const attach =
    'Attach compose.yaml, env.example and the third-party source archive to the release';
  const version = '${{ steps.version.outputs.version }}';

  it('builds the source archive from both amd64 images, after the license gate and before anything is pushed or published', () => {
    expect(at(build)).toBeGreaterThan(at('License gate'));
    expect(at('License gate')).toBeGreaterThan(at('Build web image (amd64)'));
    for (const later of ['Log in to GHCR', 'Push api image', 'Push web image', attach])
      expect(at(later)).toBeGreaterThan(at(build));
    expect(steps.get(build)).toContain(
      `pnpm third-party-source --repository "\${{ github.repository }}" --version "${version}" "$IMAGE_PREFIX-api:${version}" "$IMAGE_PREFIX-web:${version}"`,
    );
  });

  it('attaches the archive to a published release, under the name the notices point to, before the npm packages are published', () => {
    expect(steps.get(attach)).toMatch(/^ {8}if: env\.PUBLISH == 'true'$/m);
    expect(steps.get(attach)).toContain(
      `cp .env.example env.example && gh release upload "$RELEASE_TAG" compose.yaml env.example "${sourceArchiveName(version)}" --clobber`,
    );
    expect(at('Publish the public packages to npm')).toBeGreaterThan(at(attach));
    // GitHub serves a release's asset at /<repository>/releases/download/<tag>/<asset name>.
    expect(sourceArchiveAddress('octabyte-io/paperstack', '1.2.3')).toBe(
      'https://github.com/octabyte-io/paperstack/releases/download/v1.2.3/paperstack-1.2.3-third-party-source.tar.gz',
    );
  });
});
