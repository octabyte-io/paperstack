// The sharp part of the third-party source archive: sharp's prebuilt libvips (`@img/sharp-libvips-*`)
// is one shared library holding libvips and the libraries it is built with (glib, cairo, pango,
// librsvg and others, several LGPL). For each sharp-libvips release shipped, the archive holds its
// build recipe (its versions file, build scripts and each shipped platform's build files, from the
// release's tag) and every file that recipe downloads (each library's release and its patches), at the
// versions the recipe names.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { download } from './third-party-source-download.ts';
import { Refused } from './third-party-source-refused.ts';
import { type SharpLibvipsSource } from './third-party-source-plan.ts';

const recipeFiles = [
  'LICENSE',
  'README.md',
  'THIRD-PARTY-NOTICES.md',
  'build.sh',
  'versions.properties',
  'build/posix.sh',
];
const platformFiles = ['Dockerfile', 'Toolchain.cmake', 'meson.ini'];

/**
 * The sharp-libvips platform folders the package `name` (such as `@img/sharp-libvips-linuxmusl-x64`)
 * and its other shipped CPU type are built in: the release scans only the amd64 images, and the
 * arm64 ones carry the same release for arm64.
 */
const platformsOf = (name: string) => {
  const system = name.replace(/^@img\/sharp-libvips-/, '').replace(/-[^-]+$/, '');
  return [`${system}-x64`, `${system}-arm64v8`];
};

/**
 * Every address the build script `posixSh` downloads from (`$CURL <address>`), with the versions in
 * `versionsProperties` (`VERSION_<NAME>=<version>` lines) put in. Fails on an address it cannot fill.
 */
export function sharpLibvipsDownloads(posixSh: string, versionsProperties: string): string[] {
  const versions = new Map(
    [...versionsProperties.matchAll(/^(VERSION_\w+)=(\S+)$/gm)].map(
      ([, name = '', version = '']) => [name, version],
    ),
  );
  const version = (name: string) => {
    const value = versions.get(name);
    if (value === undefined)
      throw new Refused(`build/posix.sh uses ${name}, not in versions.properties`);
    return value;
  };
  return [...posixSh.matchAll(/^\s*\$CURL (https:\/\/.+?)(?: \||$)/gm)].map(([, url = '']) => {
    const filled = url
      .replace(/\$\(without_patch \$(VERSION_\w+)\)/g, (_, name: string) =>
        version(name).replace(/\.[^.]*$/, ''),
      )
      .replace(/\$\(without_prerelease \$(VERSION_\w+)\)/g, (_, name: string) =>
        version(name).replace(/-.*$/, ''),
      )
      .replace(/\$\{(VERSION_\w+)\/\/(.)\/(.)\}/g, (_, name: string, from: string, to: string) =>
        version(name).replaceAll(from, to),
      )
      .replace(/\$\{(VERSION_\w+)\}|\$(VERSION_\w+)/g, (_, braced?: string, plain?: string) =>
        version(braced ?? plain ?? ''),
      );
    if (filled.includes('$'))
      throw new Refused(`cannot fill in the address ${url} of build/posix.sh`);
    return filled;
  });
}

/** Writes each release's folder into `folder`, giving one README line per release. */
export async function sharpLibvipsSources(
  sources: readonly SharpLibvipsSource[],
  folder: string,
): Promise<string[]> {
  const lines: string[] = [];
  for (const { version, packages } of sources) {
    const name = `sharp-libvips-${version}`;
    const raw = `https://raw.githubusercontent.com/lovell/sharp-libvips/v${version}`;
    const files = [
      ...recipeFiles,
      ...packages.flatMap((pkg) =>
        platformsOf(pkg.split(' ')[0] ?? '').flatMap((platform) =>
          platformFiles.map((file) => `platforms/${platform}/${file}`),
        ),
      ),
    ];
    for (const file of new Set(files)) await download([`${raw}/${file}`], join(folder, name, file));
    const text = (file: string) => readFileSync(join(folder, name, file), 'utf8');
    const urls = sharpLibvipsDownloads(text('build/posix.sh'), text('versions.properties'));
    for (const url of urls) {
      const { host, pathname } = new URL(url);
      await download([url], join(folder, name, 'downloads', host, pathname));
    }
    writeFileSync(
      join(folder, name, 'downloads', 'ADDRESSES.txt'),
      `${urls.map((url) => `${url}\n  downloads/${new URL(url).host}${new URL(url).pathname}`).join('\n')}\n`,
    );
    lines.push(
      `${name}/: ${packages.join(', ')}. The build recipe of the sharp-libvips release v${version} (lovell/sharp-libvips on GitHub) and, under downloads/, every file it downloads (ADDRESSES.txt says from where).`,
    );
  }
  return lines;
}
