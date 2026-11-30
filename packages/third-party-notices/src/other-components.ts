// The components that ship outside npm: the image's Alpine packages, and extra files such as fonts.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { type Component, licenseFolderTextsIn, noticeTextsIn } from './component.ts';

/** The installed Alpine packages, as `apk info --license <packages>` lists them. */
export interface OsPackages {
  /** The saved output of `apk info --license`: `<name>-<version> license:`, the license, a blank line. */
  readonly licenseList: string;
  /** Where the `-doc` packages' license files were copied (`/usr/share/licenses`): `<name>/<files>`. */
  readonly licenseFiles?: string;
}

/** Every package in apk's license list, with the license files installed for it. */
export function osPackages({ licenseList, licenseFiles }: OsPackages): Component[] {
  const lines = readFileSync(licenseList, 'utf8').split('\n');
  return lines.flatMap((line, at) => {
    const heading = /^(.+)-(\d[^-]*-r\d+) license:$/.exec(line.trim());
    if (heading === null) return [];
    const [, name = '', version = ''] = heading;
    const folder = licenseFiles === undefined ? undefined : join(licenseFiles, name);
    const hasFolder = folder !== undefined && existsSync(folder);
    return [
      {
        name,
        version,
        license: lines[at + 1]?.trim() ?? '',
        licenseTexts: hasFolder ? licenseFolderTextsIn(folder) : [],
        noticeTexts: hasFolder ? noticeTextsIn(folder) : [],
        foundAt: licenseList,
      },
    ];
  });
}

interface Extra {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  /** Its license file, relative to the description file. */
  readonly licenseFile?: string;
  /** Its NOTICE file, relative to the description file. */
  readonly noticeFile?: string;
}

/** The extra components a JSON description file lists (an array of {@link Extra}). */
export function extraComponents(file: string): Component[] {
  const extras = JSON.parse(readFileSync(file, 'utf8')) as Extra[];
  const textOf = (path: string | undefined) =>
    path === undefined ? [] : [readFileSync(resolve(dirname(file), path), 'utf8')];
  return extras.map((extra) => ({
    name: extra.name,
    version: extra.version,
    license: extra.license,
    licenseTexts: textOf(extra.licenseFile),
    noticeTexts: textOf(extra.noticeFile),
    foundAt: file,
  }));
}
