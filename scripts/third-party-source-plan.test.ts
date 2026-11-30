import { describe, expect, it } from 'vitest';

import { thirdPartySourcePlan } from './third-party-source-plan.ts';

const address =
  'https://github.com/example/paperstack/releases/download/v1.2.3/paperstack-1.2.3-third-party-source.tar.gz';
const rule = '='.repeat(80);

/** A THIRD-PARTY-NOTICES.txt as the notices generator writes it, with these entries' heading lines. */
const notices = (...entries: string[][]) =>
  `${['THIRD-PARTY SOFTWARE NOTICES\n\nPaperStack ships the outside software listed below.', ...entries.map((lines) => `${lines.join('\n')}\n\nThe license text.`)].join(`\n\n${rule}\n\n`)}\n`;

/** Alpine's installed package database (`/lib/apk/db/installed`) with these packages. */
const installed = (
  ...packages: [name: string, version: string, origin: string, commit: string][]
) =>
  `${packages.map(([name, version, origin, commit]) => `C:Q1abc=\nP:${name}\nV:${version}\nA:x86_64\nL:x\no:${origin}\nc:${commit}\n`).join('\n')}\n`;

const api = {
  image: 'paperstack-api',
  notices: notices(
    ['busybox 1.37.0-r31', 'License: GPL-2.0-only', `Source code: ${address}`],
    ['busybox-binsh 1.37.0-r31', 'License: GPL-2.0-only', `Source code: ${address}`],
    [
      'nss 3.124-r0',
      'License: MPL-2.0 AND MIT',
      'Copyright (c) Mozilla',
      `Source code: ${address}`,
    ],
    ['zod 4.1.0', 'License: MIT'],
    ['musl 1.2.6-r3', 'License: MIT'],
    [
      '@img/sharp-libvips-linuxmusl-x64 1.3.4',
      'License: LGPL-3.0-or-later',
      `Source code: ${address}`,
    ],
  ),
  installedPackages: installed(
    ['busybox', '1.37.0-r31', 'busybox', 'c3ef5d1'],
    ['busybox-binsh', '1.37.0-r31', 'busybox', 'c3ef5d1'],
    ['nss', '3.124-r0', 'nss', '9a8b7c6'],
    ['musl', '1.2.6-r3', 'musl', '1d2e3f4'],
  ),
};
const web = {
  image: 'paperstack-web',
  notices: notices(
    ['busybox 1.37.0-r31', 'License: GPL-2.0-only', `Source code: ${address}`],
    [
      '@img/sharp-libvips-linuxmusl-x64 1.3.4',
      'License: LGPL-3.0-or-later',
      `Source code: ${address}`,
    ],
    [
      '@img/sharp-libvips-linuxmusl-arm64 1.3.4',
      'License: LGPL-3.0-or-later',
      `Source code: ${address}`,
    ],
  ),
  installedPackages: installed(['busybox', '1.37.0-r31', 'busybox', 'c3ef5d1']),
};

describe('the third-party source plan', () => {
  it("takes each copyleft Alpine package's source from its aport, once for all the packages it built", () => {
    expect(thirdPartySourcePlan([api, web]).alpine).toEqual([
      {
        origin: 'busybox',
        version: '1.37.0-r31',
        commit: 'c3ef5d1',
        packages: ['busybox 1.37.0-r31', 'busybox-binsh 1.37.0-r31'],
      },
      { origin: 'nss', version: '3.124-r0', commit: '9a8b7c6', packages: ['nss 3.124-r0'] },
    ]);
  });

  it("takes sharp's libvips from the sharp-libvips release of its version, once for every platform", () => {
    expect(thirdPartySourcePlan([api, web]).sharpLibvips).toEqual([
      {
        version: '1.3.4',
        packages: [
          '@img/sharp-libvips-linuxmusl-arm64 1.3.4',
          '@img/sharp-libvips-linuxmusl-x64 1.3.4',
        ],
      },
    ]);
  });

  it('takes any other copyleft npm package, a copy compiled into another included, from its npm release', () => {
    const next = {
      image: 'paperstack-web',
      notices: notices(
        ['left-pad 1.0.0', 'License: LGPL-2.1-only', `Source code: ${address}`],
        [
          '@vercel/og 1.0.1',
          'Compiled into next 16.4.3',
          'License: MPL-2.0',
          `Source code: ${address}`,
        ],
      ),
      installedPackages: installed(),
    };

    expect(thirdPartySourcePlan([next, next]).npm).toEqual([
      { name: '@vercel/og', version: '1.0.1' },
      { name: 'left-pad', version: '1.0.0' },
    ]);
    expect(thirdPartySourcePlan([next]).unknown).toEqual([]);
  });

  it('names each copyleft component it knows no source for, and the image it is in', () => {
    const odd = {
      image: 'paperstack-web',
      notices: notices(
        [
          'some-copy',
          'Compiled into next 16.4.3',
          'License: LGPL-2.1-only',
          `Source code: ${address}`,
        ],
        ['readline 8.3.3-r1', 'License: GPL-3.0-or-later', `Source code: ${address}`],
      ),
      // readline is installed at another version than the notices list.
      installedPackages: installed(['readline', '8.3.3-r2', 'readline', 'abc']),
    };

    expect(thirdPartySourcePlan([odd]).unknown).toEqual([
      'readline 8.3.3-r1 (paperstack-web)',
      'some-copy (paperstack-web)',
    ]);
    expect(thirdPartySourcePlan([api, web]).unknown).toEqual([]);
  });

  it('gives every source archive address the notices point to', () => {
    const other = { ...web, notices: web.notices.replaceAll('v1.2.3', 'v1.2.2') };

    expect(thirdPartySourcePlan([api, web]).addresses).toEqual([address]);
    expect(thirdPartySourcePlan([api, other]).addresses).toEqual([
      address,
      address.replaceAll('v1.2.3', 'v1.2.2'),
    ]);
  });
});
