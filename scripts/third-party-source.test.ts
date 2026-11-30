import { describe, expect, it } from 'vitest';

import { sourceArchiveAddress, sourceArchiveName } from '@paperstack/third-party-notices';

import { releaseSteps } from './release-workflow.ts';

describe('the release workflow', () => {
  const { steps, before } = releaseSteps();
  const build = 'Third-party source archive';
  const attach =
    'Attach compose.yaml, env.example and the third-party source archive to the release';

  it('builds the source archive from both amd64 images, after the license gate and before anything is pushed or published', () => {
    expect(before('License gate', build)).toBe(true);
    expect(before('Build the amd64 images', 'License gate')).toBe(true);
    for (const later of ['Push api image', 'Push web image', attach])
      expect(before(build, later)).toBe(true);
    expect(steps.get(build)).toContain('VERSION: ${{ needs.version.outputs.version }}');
    expect(steps.get(build)).toContain(
      'pnpm third-party-source --repository "${{ github.repository }}" --version "$VERSION" "$IMAGE_PREFIX-api:$VERSION" "$IMAGE_PREFIX-web:$VERSION"',
    );
  });

  it('attaches the archive to a published release, under the name the notices point to, before the npm packages are published', () => {
    expect(steps.get(attach)).toMatch(/^ {8}if: env\.PUBLISH == 'true'$/m);
    expect(steps.get(attach)).toContain(
      `cp .env.example env.example && gh release upload "$RELEASE_TAG" compose.yaml env.example "${sourceArchiveName('${{ needs.version.outputs.version }}')}" --clobber`,
    );
    expect(before(attach, 'Publish the public packages to npm')).toBe(true);
    // GitHub serves a release's asset at /<repository>/releases/download/<tag>/<asset name>.
    expect(sourceArchiveAddress('octabyte-io/paperstack', '1.2.3')).toBe(
      'https://github.com/octabyte-io/paperstack/releases/download/v1.2.3/paperstack-1.2.3-third-party-source.tar.gz',
    );
  });
});
