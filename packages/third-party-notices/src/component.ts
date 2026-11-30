// One piece of outside software that ships, as the notices list it, and what reading its license
// files gives. Every reader (npm packages, OS packages, extra files) finds components this way.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export interface Component {
  readonly name: string;
  /** Its version; empty when it states none (some copies compiled into another package). */
  readonly version: string;
  /** `<name> <version>` of the package it ships compiled into, when it ships inside another one. */
  readonly compiledInto?: string;
  /** Its SPDX license expression, as the component states it; empty when it states none. */
  readonly license: string;
  /** Its full license texts, as it ships them, in file name order. */
  readonly licenseTexts: readonly string[];
  /** Its Apache NOTICE texts, in file name order. */
  readonly noticeTexts: readonly string[];
  /** Where it was found, so a problem can point at it. */
  readonly foundAt: string;
}

const licenseFileName = /^(LICEN[CS]E|COPYING|UNLICENSE)([.\-_].*)?$/i;
const noticeFileName = /^NOTICE([.\-_].*)?$/i;

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

/** The texts of the files in a folder whose names `named` accepts, in name order. */
function textsOf(folder: string, named: (name: string) => boolean): string[] {
  return readdirSync(folder)
    .filter((name) => named(name) && isFile(join(folder, name)))
    .sort()
    .map((name) => readFileSync(join(folder, name), 'utf8'));
}

export const licenseTextsIn = (folder: string) =>
  textsOf(folder, (name) => licenseFileName.test(name));
export const noticeTextsIn = (folder: string) =>
  textsOf(folder, (name) => noticeFileName.test(name));

/**
 * The license texts in a folder that holds only license files, such as an Alpine package's
 * `/usr/share/licenses/<name>/`: every file but its NOTICE files, whatever its name.
 */
export const licenseFolderTextsIn = (folder: string) =>
  textsOf(folder, (name) => !noticeFileName.test(name));
