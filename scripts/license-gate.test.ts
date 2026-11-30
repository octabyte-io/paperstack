import { describe, expect, it } from 'vitest';

import { parseLicenseAllowlist, readLicenseAllowlist, unlistedLicenses } from './license-gate.ts';
import { releaseSteps } from './release-workflow.ts';

/** A Trivy license report (`--scanners license --format json`) of one image, in Trivy's own shape. */
const report = {
  Results: [
    {
      Target: 'OS Packages',
      Class: 'license',
      Licenses: [{ PkgName: 'busybox', FilePath: '', Name: 'GPL-2.0-only' }],
    },
    {
      Target: 'Node.js',
      Class: 'license',
      Licenses: [
        { PkgName: 'zod', FilePath: 'app/node_modules/zod/package.json', Name: 'MIT' },
        { PkgName: 'left-pad', FilePath: 'app/node_modules/left-pad/package.json', Name: 'WTFPL' },
      ],
    },
    { Target: 'Node.js', Class: 'lang-pkgs' },
  ],
};

describe('the license gate', () => {
  it('names each license not on the allowlist, with its package and where it was found', () => {
    expect(unlistedLicenses(report, parseLicenseAllowlist('MIT # most npm packages\n'))).toEqual([
      'busybox (OS Packages): GPL-2.0-only',
      'left-pad (app/node_modules/left-pad/package.json): WTFPL',
    ]);
  });

  it('passes an image whose every license is on the allowlist', () => {
    expect(unlistedLicenses(report, parseLicenseAllowlist('MIT\nGPL-2.0-only\n\nWTFPL\n'))).toEqual(
      [],
    );
  });

  it('allows a license given with "only for" for the packages named alone', () => {
    const allows = parseLicenseAllowlist('WTFPL, only for left-pad, right-pad\nMIT\n');

    expect(unlistedLicenses(report, allows)).toEqual(['busybox (OS Packages): GPL-2.0-only']);
    expect(allows('WTFPL', 'right-pad')).toBe(true);
    expect(allows('WTFPL', 'up-pad')).toBe(false);
  });

  it('allows the copyleft licenses PaperStack knowingly ships, and nothing it does not', () => {
    const allows = readLicenseAllowlist();

    for (const [license, pkg] of [
      ['GPL-2.0-only', 'busybox'],
      ['GPL-3.0-or-later', 'libimagequant'], // linked by vips, so vipsthumbnail is GPL-3 as shipped
      ['LGPL-3.0-or-later', '@img/sharp-libvips-linuxmusl-x64'], // sharp's libvips, in both images
      ['MPL-2.0', 'nss'],
      ['OFL-1.1', '@fontsource-variable/inter'],
      ['Bitstream-Vera', 'font-dejavu'],
      ['SEE LICENSE IN README.md AND LICENSE', 'dejavu-fonts-ttf'], // the Bitstream Vera license
      ['CC-BY-4.0', 'caniuse-lite'],
      ['FSL-1.1-ALv2', '@paperstack/api'],
    ] as const)
      expect(allows(license, pkg), `${license} for ${pkg}`).toBe(true);
    for (const license of [
      'AGPL-3.0-only',
      'AGPL-3.0-or-later',
      'SSPL-1.0',
      'BUSL-1.1',
      'UNLICENSED',
    ])
      expect(allows(license, 'any-package'), license).toBe(false);
    expect(allows('custom', 'any-package')).toBe(false);
  });
});

describe('the release workflow', () => {
  const { workflow, steps, before } = releaseSteps();

  it('runs the license gate after both amd64 images are built and before anything is pushed or published', () => {
    expect(before('Build the amd64 images', 'License gate')).toBe(true);
    for (const later of [
      'Push api image',
      'Push web image',
      'Attach compose.yaml, env.example and the third-party source archive to the release',
      'Publish the public packages to npm',
    ])
      expect(before('License gate', later)).toBe(true);
    expect(steps.get('License gate')).toContain('VERSION: ${{ needs.version.outputs.version }}');
    expect(steps.get('License gate')).toContain(
      'pnpm license-gate "$IMAGE_PREFIX-api:$VERSION" "$IMAGE_PREFIX-web:$VERSION"',
    );
  });

  it('pushes both images only for a published release, each with an SBOM attached', () => {
    for (const push of ['Push api image', 'Push web image']) {
      expect(steps.get(push)).toMatch(/^ {10}push: \$\{\{ env\.PUBLISH == 'true' \}\}$/m);
      expect(steps.get(push)).toMatch(/^ {10}sbom: \$\{\{ env\.PUBLISH == 'true' \}\}$/m);
    }
  });

  it('runs only when a release is published or by hand, never on push', () => {
    const triggers = /^on:\n((?: {2}.*\n)+)/m.exec(workflow)?.[1] ?? '';

    expect(triggers.match(/^ {2}\S[^:]*/gm)).toEqual(['  release', '  workflow_dispatch']);
  });
});
